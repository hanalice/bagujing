/**
 * S339：生产未配置或仍为仓库占位值的 JWT_SECRET / AI_CLIENT_CREDENTIALS 时拒绝启动。
 * 验收 ID 对齐 docs/test_cases.md 第 2 章 AC-BOOT-01 ~ AC-BOOT-03。
 * 子进程从临时目录启动，避免读到仓库 backend/.env；不联网、不调真实上游。
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listInsecureBootSecrets } from '../boot-secrets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '../server-express.js');

const PLACEHOLDER_JWT = 'bagujing-secret-2026';
const CHANGE_ME_JWT = 'CHANGE_ME_JWT_SECRET';
const PLACEHOLDER_CREDS = 'web:change_me';
const CHANGE_ME_CREDS = 'web:CHANGE_ME_CLIENT_SECRET';
const REAL_JWT = `s339-jwt-${process.pid}-not-placeholder`;
const REAL_CREDS = `web:s339-client-${process.pid}-not-placeholder`;
const DEMO_ACCESS_CODE = `s339-demo-${process.pid}`;

const children = [];
const tempDirs = [];

/**
 * 申请本机空闲端口，供子进程 listen 或断言未监听。
 * @returns {Promise<number>}
 */
function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on('error', reject);
  });
}

/**
 * 构造隔离子进程环境：去掉 SKIP_LISTEN，避免误跳过启动校验。
 * @param {Record<string, string | undefined>} overrides
 * @returns {NodeJS.ProcessEnv}
 */
function buildSpawnEnv(overrides = {}) {
  const env = {
    ...process.env,
    ENABLE_SQLITE: 'false',
    REDIS_URL: '',
    OPENAI_API_KEY: '',
  };
  delete env.BAGUJING_SKIP_LISTEN;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = String(value);
  }
  return env;
}

/**
 * 在临时 cwd 启动 server-express，收集标准输出与错误输出。
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ child: import('node:child_process').ChildProcess, output: () => string, tmpDir: string }}
 */
function spawnServer(env) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `s339-boot-${process.pid}-`));
  tempDirs.push(tmpDir);
  const child = spawn(process.execPath, [SERVER_PATH], {
    cwd: tmpDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });
  return {
    child,
    tmpDir,
    output: () => `${stdout}\n${stderr}`,
  };
}

/**
 * 等待子进程退出。
 * @param {import('node:child_process').ChildProcess} child
 * @param {number} timeoutMs
 * @returns {Promise<{ code: number | null, signal: NodeJS.Signals | null }>}
 */
function waitForExit(child, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`进程在 ${timeoutMs}ms 内未退出`));
    }, timeoutMs);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * 轮询健康检查，直到服务可访问或超时。
 * @param {number} port
 * @param {number} timeoutMs
 * @returns {Promise<Response>}
 */
async function waitForHealth(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return res;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw lastError || new Error(`健康检查在 ${timeoutMs}ms 内未就绪`);
}

/**
 * 断言本机端口当前无法建立 HTTP 连接。
 * @param {number} port
 */
async function assertPortClosed(port) {
  await assert.rejects(
    () => fetch(`http://127.0.0.1:${port}/api/health`),
    (err) => err instanceof Error,
  );
  await assert.rejects(
    () => fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'demo', password: 'unused' }),
    }),
    (err) => err instanceof Error,
  );
}

/**
 * 日志与输出不得包含给定密钥原文。
 * @param {string} text
 * @param {string[]} secrets
 */
function assertNoSecretLeak(text, secrets) {
  for (const secret of secrets) {
    assert.equal(text.includes(secret), false, '启动输出不得包含密钥或凭证原文');
  }
}

/**
 * 生产环境启动失败：非零退出、不监听、日志不含密钥原文。
 * @param {Record<string, string | undefined>} envOverrides
 * @param {string[]} secrets
 */
async function assertProductionRefusesStart(envOverrides, secrets) {
  const port = await getFreePort();
  const spawned = spawnServer(buildSpawnEnv({
    NODE_ENV: 'production',
    PORT: String(port),
    ...envOverrides,
  }));
  const exited = await waitForExit(spawned.child, 8000);
  assert.notEqual(exited.code, 0);
  assert.equal(exited.code === null, false);
  const output = spawned.output();
  assert.match(output, /生产环境拒绝启动/);
  assert.doesNotMatch(output, /Express server running/);
  assertNoSecretLeak(output, secrets);
  await assertPortClosed(port);
}

afterEach(() => {
  for (const child of children.splice(0)) {
    if (!child.killed && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('S339 启动密钥校验', () => {
  it('AC-BOOT-01: production 缺 JWT_SECRET 时不 listen 且退出码非 0', async () => {
    await assertProductionRefusesStart(
      {
        JWT_SECRET: undefined,
        AI_CLIENT_CREDENTIALS: REAL_CREDS,
      },
      [REAL_CREDS, PLACEHOLDER_JWT, CHANGE_ME_JWT],
    );
  });

  it('AC-BOOT-01: production JWT_SECRET=bagujing-secret-2026 时不 listen 且退出码非 0', async () => {
    await assertProductionRefusesStart(
      {
        JWT_SECRET: PLACEHOLDER_JWT,
        AI_CLIENT_CREDENTIALS: REAL_CREDS,
      },
      [PLACEHOLDER_JWT, REAL_CREDS],
    );
  });

  it('AC-BOOT-01: production JWT_SECRET 为空白或 CHANGE_ME_JWT_SECRET 时拒绝启动', async () => {
    await assertProductionRefusesStart(
      {
        JWT_SECRET: '   ',
        AI_CLIENT_CREDENTIALS: REAL_CREDS,
      },
      [REAL_CREDS, PLACEHOLDER_JWT],
    );
    await assertProductionRefusesStart(
      {
        JWT_SECRET: CHANGE_ME_JWT,
        AI_CLIENT_CREDENTIALS: REAL_CREDS,
      },
      [CHANGE_ME_JWT, REAL_CREDS],
    );
  });

  it('AC-BOOT-02: production 缺 AI_CLIENT_CREDENTIALS 时不 listen 且退出码非 0', async () => {
    await assertProductionRefusesStart(
      {
        JWT_SECRET: REAL_JWT,
        AI_CLIENT_CREDENTIALS: undefined,
      },
      [REAL_JWT, PLACEHOLDER_CREDS, CHANGE_ME_CREDS],
    );
  });

  it('AC-BOOT-02: production AI_CLIENT_CREDENTIALS=web:change_me 时不 listen 且退出码非 0', async () => {
    await assertProductionRefusesStart(
      {
        JWT_SECRET: REAL_JWT,
        AI_CLIENT_CREDENTIALS: PLACEHOLDER_CREDS,
      },
      [PLACEHOLDER_CREDS, REAL_JWT],
    );
  });

  it('AC-BOOT-02: production 客户端凭证为空白或 CHANGE_ME 占位时拒绝启动', async () => {
    await assertProductionRefusesStart(
      {
        JWT_SECRET: REAL_JWT,
        AI_CLIENT_CREDENTIALS: '  ',
      },
      [REAL_JWT, PLACEHOLDER_CREDS],
    );
    await assertProductionRefusesStart(
      {
        JWT_SECRET: REAL_JWT,
        AI_CLIENT_CREDENTIALS: CHANGE_ME_CREDS,
      },
      [CHANGE_ME_CREDS, REAL_JWT],
    );
  });

  it('AC-BOOT-03: 非 production 缺项或占位时有 error 日志且不因本校验退出', async () => {
    const port = await getFreePort();
    const dbPath = path.join(os.tmpdir(), `s339-boot-demo-${process.pid}.sqlite3`);
    const spawned = spawnServer(buildSpawnEnv({
      NODE_ENV: 'development',
      PORT: String(port),
      JWT_SECRET: undefined,
      AI_CLIENT_CREDENTIALS: PLACEHOLDER_CREDS,
      ENABLE_SQLITE: 'true',
      SQLITE_DB: dbPath,
      DEMO_MODE: 'true',
      DEMO_ACCESS_CODE,
      AI_REQUIRE_SIGNED_HEADERS: 'false',
      AI_AUDIT_FILE_PATH: path.join(os.tmpdir(), `s339-boot-audit-${process.pid}.ndjson`),
    }));

    await waitForHealth(port, 10000);
    const dbDeadline = Date.now() + 10000;
    while (!spawned.output().includes('Database pool initialized') && Date.now() < dbDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.match(spawned.output(), /Database pool initialized/);
    assert.equal(spawned.child.exitCode, null);
    const output = spawned.output();
    assert.match(output, /非生产环境告警/);
    assertNoSecretLeak(output, [PLACEHOLDER_JWT, PLACEHOLDER_CREDS, CHANGE_ME_JWT, CHANGE_ME_CREDS]);

    const loginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'demo', password: DEMO_ACCESS_CODE }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = await loginRes.json();
    assert.equal(loginBody.code, 0);
    const token = loginBody.data.token;
    assert.ok(token);

    const problemsRes = await fetch(`http://127.0.0.1:${port}/api/problems`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(problemsRes.status, 200);

    const chatRes = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ message: '请讲解事件循环' }),
    });
    assert.equal(chatRes.status, 200);
    const chatText = await chatRes.text();
    assert.match(chatText, /离线 Demo 模式|delta|done/);

    spawned.child.kill('SIGTERM');
    await waitForExit(spawned.child, 5000);
    for (const suffix of ['', '-shm', '-wal']) {
      try { fs.unlinkSync(`${dbPath}${suffix}`); } catch { /* ignore */ }
    }
  });

  it('production 两项均为非占位值时可进入 listen', async () => {
    const port = await getFreePort();
    const spawned = spawnServer(buildSpawnEnv({
      NODE_ENV: 'production',
      PORT: String(port),
      JWT_SECRET: REAL_JWT,
      AI_CLIENT_CREDENTIALS: REAL_CREDS,
    }));
    const health = await waitForHealth(port, 8000);
    assert.equal(health.status, 200);
    assert.equal(spawned.child.exitCode, null);
    assertNoSecretLeak(spawned.output(), [REAL_JWT, REAL_CREDS]);
    spawned.child.kill('SIGTERM');
    await waitForExit(spawned.child, 5000);
  });

  it('BAGUJING_SKIP_LISTEN=1 导入时不因缺密钥退出', async () => {
    const spawned = spawnServer(buildSpawnEnv({
      NODE_ENV: 'production',
      BAGUJING_SKIP_LISTEN: '1',
      JWT_SECRET: undefined,
      AI_CLIENT_CREDENTIALS: undefined,
    }));
    const exited = await waitForExit(spawned.child, 8000);
    assert.equal(exited.code, 0);
    assert.doesNotMatch(spawned.output(), /生产环境拒绝启动/);
  });

  it('listInsecureBootSecrets 识别空值、空白与仓库占位，忽略非占位实值', () => {
    assert.deepEqual(
      listInsecureBootSecrets({}),
      ['JWT_SECRET', 'AI_CLIENT_CREDENTIALS'],
    );
    assert.deepEqual(
      listInsecureBootSecrets({
        JWT_SECRET: `  ${PLACEHOLDER_JWT}  `,
        AI_CLIENT_CREDENTIALS: CHANGE_ME_CREDS,
      }),
      ['JWT_SECRET', 'AI_CLIENT_CREDENTIALS'],
    );
    assert.deepEqual(
      listInsecureBootSecrets({
        JWT_SECRET: REAL_JWT,
        AI_CLIENT_CREDENTIALS: REAL_CREDS,
      }),
      [],
    );
  });
});
