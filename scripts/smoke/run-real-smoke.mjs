#!/usr/bin/env node
/**
 * @file run-real-smoke.mjs
 * @description 真实全栈冒烟编排：构建前端产物 → 临时 SQLite 种子 → 本地 LLM 桩 → 后端 → 静态服务（代理 /api，与生产 Nginx 同形）
 *              → Playwright（frontend/playwright.smoke.config.ts，不 mock 任何业务接口）→ 清理子进程。
 *              结论由 judge-smoke.mjs 判定：PASS 退出 0，否则退出 1。
 *              【不接入】scripts/qa-report.sh、pre-commit 与 qa.yml 的默认流程；仅手动运行或部署前经 .github/workflows/smoke.yml 触发。
 * 用法：node scripts/smoke/run-real-smoke.mjs [--skip-build] [--grep SMOKE-05]
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedSmokeDb, SMOKE_CLIENT_ID, createSmokeCredentials } from './seed-smoke-db.mjs';
import { startLlmStub } from './llm-stub.mjs';
import { judgeSmokeRun } from './judge-smoke.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const FRONTEND = path.join(PROJECT_ROOT, 'frontend');
const BACKEND = path.join(PROJECT_ROOT, 'backend');

const LLM_PORT = Number(process.env.SMOKE_LLM_PORT || 3999);
const BACKEND_PORT = Number(process.env.SMOKE_BACKEND_PORT || 3101);
const WEB_PORT = Number(process.env.SMOKE_WEB_PORT || 4174);
const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;

const skipBuild = process.argv.includes('--skip-build');
const children = [];

/** 与 qa-report.sh 的 pin_playwright_browsers 一致：沙盒注入的临时浏览器目录改回本机缓存。 */
function pinPlaywrightBrowsers(env) {
  const defaultDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  const current = env.PLAYWRIGHT_BROWSERS_PATH || '';
  if (/cursor-sandbox-cache|^\/tmp\//.test(current)) {
    if (fs.existsSync(defaultDir)) env.PLAYWRIGHT_BROWSERS_PATH = defaultDir;
    else delete env.PLAYWRIGHT_BROWSERS_PATH;
  }
  return env;
}

/** 轮询 URL 直到 2xx/3xx/4xx（服务已起来即可），超时抛错。 */
async function waitForHttp(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`等待 ${url} 超时：${lastError?.message || 'unknown'}`);
}

/** 启动子进程并登记，便于统一清理；输出以 [smoke:name] 前缀透传。 */
function startChild(name, command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  const prefix = `[smoke:${name}] `;
  child.stdout.on('data', (buf) => process.stdout.write(prefix + buf.toString()));
  child.stderr.on('data', (buf) => process.stderr.write(prefix + buf.toString()));
  children.push(child);
  return child;
}

/**
 * 异步运行 Playwright 冒烟配置（不阻塞事件循环）。输出既实时透传到终端，也累积返回供判定。
 * @returns {Promise<{ exitCode: number, output: string }>}
 */
function runPlaywright(extraArgs, env) {
  return new Promise((resolve) => {
    const child = spawn(
      'npx',
      ['playwright', 'test', '-c', 'playwright.smoke.config.ts', ...extraArgs],
      { cwd: FRONTEND, env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let output = '';
    const tee = (buf) => {
      const text = buf.toString();
      output += text;
      process.stdout.write(text);
    };
    child.stdout.on('data', tee);
    child.stderr.on('data', tee);
    child.on('exit', (code) => resolve({ exitCode: code ?? 1, output }));
    child.on('error', (err) => resolve({ exitCode: 1, output: output + String(err) }));
  });
}

/**
 * 把冒烟结论写入 GitHub Step Summary（仅在 Actions 中生效）。
 * @param {{ status: string, pass: number, fail: number, reason: string }} verdict
 */
function writeStepSummary(verdict) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const icon = verdict.status === 'PASS' ? '✅ PASS' : '❌ FAIL';
  fs.appendFileSync(
    file,
    `## 真实全栈冒烟\n\n| 结论 | 通过 | 失败 | 原因 |\n| :--- | :---: | :---: | :--- |\n| ${icon} | ${verdict.pass} | ${verdict.fail} | ${verdict.reason} |\n`,
  );
}

function killChildren() {
  for (const child of children) {
    if (!child.killed && child.exitCode === null) child.kill('SIGTERM');
  }
}

/**
 * 构建前端产物；client secret 为本次运行随机生成的值，与后端 AI_CLIENT_CREDENTIALS 对齐。
 * @param {{ clientSecret: string }} credentials
 */
function buildFrontend(credentials) {
  const env = {
    ...process.env,
    VITE_AI_CLIENT_ID: SMOKE_CLIENT_ID,
    VITE_AI_CLIENT_SECRET: credentials.clientSecret,
  };
  const result = spawnSync('npx', ['vite', 'build'], { cwd: FRONTEND, env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`前端构建失败（退出码 ${result.status}）`);
}

async function main() {
  const credentials = createSmokeCredentials();
  if (!skipBuild) buildFrontend(credentials);
  const distDir = path.join(FRONTEND, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`缺少前端产物 ${distDir}/index.html，请去掉 --skip-build 重新构建`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bagujing-smoke-'));
  const dbPath = path.join(tmpDir, 'smoke.sqlite3');
  await seedSmokeDb(dbPath, credentials);

  const llm = await startLlmStub(LLM_PORT);
  const cleanup = async () => {
    killChildren();
    await llm.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  process.on('SIGINT', () => { cleanup().finally(() => process.exit(130)); });
  process.on('SIGTERM', () => { cleanup().finally(() => process.exit(143)); });

  try {
    startChild('backend', process.execPath, ['src/server-express.js'], {
      cwd: BACKEND,
      env: {
        ...process.env,
        PORT: String(BACKEND_PORT),
        JWT_SECRET: credentials.jwtSecret,
        ENABLE_SQLITE: 'true',
        SQLITE_DB: dbPath,
        REDIS_URL: '',
        AI_AUDIT_FILE_PATH: path.join(tmpDir, 'ai-audit.ndjson'),
        OPENAI_API_KEY: credentials.llmApiKey,
        OPENAI_BASE_URL: `http://127.0.0.1:${LLM_PORT}/v1`,
        OPENAI_BASE_URL_FALLBACK: '',
        OPENAI_MODEL: 'smoke-chat-model',
        OPENAI_CHAT_MODEL: '',
        OPENAI_GENERATION_MODEL: '',
        AI_GUARD_ENABLED: 'true',
        AI_REQUIRE_SIGNED_HEADERS: 'true',
        AI_DEFAULT_CLIENT_ID: SMOKE_CLIENT_ID,
        AI_CLIENT_CREDENTIALS: `${SMOKE_CLIENT_ID}:${credentials.clientSecret}`,
        AI_ALLOWED_ORIGINS: `${WEB_ORIGIN},http://localhost:${WEB_PORT}`,
        AI_METRICS_TOKEN: '',
      },
    });
    await waitForHttp(`http://127.0.0.1:${BACKEND_PORT}/api/health`);

    startChild('web', process.execPath, [path.join(PROJECT_ROOT, 'scripts', 'static-server.js')], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        PM2_SERVE_PATH: distDir,
        PM2_SERVE_PORT: String(WEB_PORT),
        PM2_SERVE_HOST: '127.0.0.1',
        PM2_SERVE_SPA: 'true',
        STATIC_API_PROXY_ENABLED: 'true',
        STATIC_API_PROXY_TARGET: `http://127.0.0.1:${BACKEND_PORT}`,
        STATIC_LOG_LEVEL: 'warn',
      },
    });
    await waitForHttp(`${WEB_ORIGIN}/`);

    // 口令经环境变量传给 Playwright 用例，与种子库中的哈希对应。
    const pwEnv = pinPlaywrightBrowsers({
      ...process.env,
      SMOKE_BASE_URL: WEB_ORIGIN,
      SMOKE_PASSWORD: credentials.password,
    });
    // 其余参数原样透传给 playwright（如 --grep SMOKE-05），便于单独排查。
    const extraArgs = process.argv.slice(2).filter((arg) => arg !== '--skip-build');
    // 必须异步等待：同进程内的 LLM 桩依赖事件循环，spawnSync 会让上游请求永久挂起。
    const { exitCode, output } = await runPlaywright(extraArgs, pwEnv);
    const verdict = judgeSmokeRun({ exitCode, output });
    console.log(`\n冒烟结论：${verdict.status}（通过 ${verdict.pass}，失败 ${verdict.fail}，原因 ${verdict.reason}）`);
    writeStepSummary(verdict);
    await cleanup();
    process.exit(verdict.status === 'PASS' ? 0 : 1);
  } catch (err) {
    console.error(`❌ 真实冒烟失败：${err.message}`);
    await cleanup();
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`❌ 真实冒烟异常：${err.stack || err.message}`);
  killChildren();
  process.exit(1);
});
