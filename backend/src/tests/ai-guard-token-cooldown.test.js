/**
 * S334：无效 client token 仍按 clientId 计数；达阈时只把当前 IP 写入冷却集合。
 * 用例 ID 与 docs/test_cases.md §2.69 对齐。
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAiGuard } from '../security/ai-guard.js';

const CLIENT_ID = 'web';
const CLIENT_SECRET = 'change_me';
const BRUTE_THRESHOLD = 3;
const COOLDOWN_MS = 60_000;
const IP_A = '203.0.113.10';
const IP_B = '203.0.113.20';
/** 固定在同一 UTC 日，假时钟前进 15 分钟不会触发日切清空 riskEvents */
const T0 = Date.UTC(2026, 5, 15, 12, 0, 0);

const ENV_KEYS = [
  'AI_AUDIT_FILE_PATH',
  'AI_REQUIRE_SIGNED_HEADERS',
  'AI_CLIENT_CREDENTIALS',
  'AI_ALLOWED_ORIGINS',
  'AI_RATE_LIMIT_CLIENT_PER_MINUTE',
  'AI_RATE_LIMIT_CLIENT_PER_HOUR',
  'AI_RATE_LIMIT_IP_PER_MINUTE',
  'AI_MAX_CONCURRENCY_PER_CLIENT',
  'AI_DAILY_REQUEST_LIMIT_PER_CLIENT',
  'AI_DAILY_TOKEN_LIMIT_PER_CLIENT',
  'AI_GLOBAL_DAILY_REQUEST_LIMIT',
  'AI_GLOBAL_DAILY_TOKEN_LIMIT',
];

const savedEnv = {};

function saveEnv() {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
  }
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

function applyBaseEnv(auditFile) {
  process.env.AI_AUDIT_FILE_PATH = auditFile;
  process.env.AI_REQUIRE_SIGNED_HEADERS = 'true';
  process.env.AI_CLIENT_CREDENTIALS = `${CLIENT_ID}:${CLIENT_SECRET}`;
  process.env.AI_ALLOWED_ORIGINS = 'http://localhost,http://127.0.0.1';
  process.env.AI_RATE_LIMIT_CLIENT_PER_MINUTE = '1000';
  process.env.AI_RATE_LIMIT_CLIENT_PER_HOUR = '10000';
  process.env.AI_RATE_LIMIT_IP_PER_MINUTE = '1000';
  process.env.AI_MAX_CONCURRENCY_PER_CLIENT = '100';
  process.env.AI_DAILY_REQUEST_LIMIT_PER_CLIENT = '10000';
  process.env.AI_DAILY_TOKEN_LIMIT_PER_CLIENT = '1000000';
  process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT = '100000';
  process.env.AI_GLOBAL_DAILY_TOKEN_LIMIT = '10000000';
}

/** 审计异步落盘，读取前轮询至期望条数 */
async function readAuditLines(auditFile, expectedCount, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const raw = fs.existsSync(auditFile) ? fs.readFileSync(auditFile, 'utf8').trim() : '';
    const lines = raw ? raw.split('\n') : [];
    if (lines.length >= expectedCount) return lines.map((line) => JSON.parse(line));
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`审计日志在 ${timeoutMs}ms 内未写满 ${expectedCount} 条`);
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

/**
 * 六元组齐全但 client token 错误，且每次 signature 不同。
 * @param {{ body?: unknown, ip?: string }} [opts]
 */
function buildBadTokenHeaders({ body = { message: 'probe' }, ip = IP_A } = {}) {
  const bodyHash = sha256Hex(JSON.stringify(body ?? {}));
  return {
    'x-client-id': CLIENT_ID,
    'x-client-token': 'wrong-token-value',
    'x-ts': String(T0),
    'x-nonce': randomUUID(),
    'x-signature': `sig-${randomUUID().replace(/-/g, '')}`,
    'x-body-sha256': bodyHash,
    'x-forwarded-for': ip,
    origin: 'http://localhost',
  };
}

/**
 * @param {{ body?: unknown, headers?: Record<string, string>, user?: object|null }} opts
 */
function mockHttp({
  method = 'POST',
  path: reqPath = '/api/chat',
  body = { message: 'probe' },
  headers = {},
  user = { clientId: CLIENT_ID },
} = {}) {
  let statusCode = 200;
  const jsonCalls = [];
  const normalizedHeaders = {};
  for (const [key, value] of Object.entries(headers)) {
    normalizedHeaders[String(key).toLowerCase()] = value;
  }

  const req = {
    method,
    path: reqPath,
    body,
    headers: { ...normalizedHeaders },
    user: user === null ? undefined : user,
    header(name) {
      const key = String(name).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(normalizedHeaders, key)) {
        return normalizedHeaders[key];
      }
      if (key === 'x-request-id') return 'test-req-s334';
      return '';
    },
  };

  const res = {
    json(payload) {
      jsonCalls.push(payload);
      return this;
    },
    status(code) {
      statusCode = code;
      return this;
    },
    setHeader() {},
    getHeader(name) {
      return name === 'X-Request-Id' ? 'test-req-s334' : undefined;
    },
    once() {},
  };

  return {
    req,
    res,
    jsonCalls,
    get statusCode() {
      return statusCode;
    },
  };
}

/**
 * 连续错误 token 直到跨过阈值。返回末次 HTTP 夹具。
 * @param {ReturnType<typeof createAiGuard>} guard
 * @param {string} ip
 */
async function driveToThreshold(guard, ip) {
  let last;
  for (let i = 0; i < BRUTE_THRESHOLD; i += 1) {
    const body = { message: `burst-${ip}-${i}` };
    last = mockHttp({ body, headers: buildBadTokenHeaders({ body, ip }) });
    let nextCount = 0;
    await guard.middleware(last.req, last.res, () => { nextCount += 1; });
    assert.equal(nextCount, 0);
  }
  return last;
}

describe('S334: 无效 client token 达阈后按 IP 冷却', () => {
  saveEnv();
  const auditFiles = [];

  afterEach(() => {
    restoreEnv();
    for (const file of auditFiles.splice(0)) {
      try { fs.unlinkSync(file); } catch { /* ignore */ }
    }
  });

  it('UT-TOKEN-COOL-01: 假时钟下 IP-A 达阈后冷却期内再请求仍 403', async () => {
    const auditFile = path.join(os.tmpdir(), `ai-audit-s334-01-${process.pid}.ndjson`);
    auditFiles.push(auditFile);
    applyBaseEnv(auditFile);
    let clock = T0;
    const guard = createAiGuard({
      jwtSecret: 'test',
      clientTokenBruteThreshold: BRUTE_THRESHOLD,
      clientTokenCooldownMs: COOLDOWN_MS,
      nowFn: () => clock,
    });

    const crossed = await driveToThreshold(guard, IP_A);
    assert.equal(crossed.statusCode, 403);
    assert.deepEqual(crossed.jsonCalls[0], { code: 403, message: 'Client temporarily blocked' });

    clock = T0 + COOLDOWN_MS - 1;
    const body = { message: 'still-cooling' };
    const again = mockHttp({ body, headers: buildBadTokenHeaders({ body, ip: IP_A }) });
    let nextCount = 0;
    await guard.middleware(again.req, again.res, () => { nextCount += 1; });
    assert.equal(nextCount, 0);
    assert.equal(again.statusCode, 403);
    assert.deepEqual(again.jsonCalls[0], { code: 403, message: 'Client temporarily blocked' });

    const audits = await readAuditLines(auditFile, BRUTE_THRESHOLD + 1);
    assert.equal(audits[BRUTE_THRESHOLD - 1].reason, 'client_token_bruteforce');
    assert.equal(audits[BRUTE_THRESHOLD].reason, 'client_token_bruteforce');
    assert.equal(audits[BRUTE_THRESHOLD].decision, 'reject');
  });

  it('UT-TOKEN-COOL-02: 冷却结束后不再仅因旧冷却条目 403', async () => {
    const auditFile = path.join(os.tmpdir(), `ai-audit-s334-02-${process.pid}.ndjson`);
    auditFiles.push(auditFile);
    applyBaseEnv(auditFile);
    let clock = T0;
    const guard = createAiGuard({
      jwtSecret: 'test',
      clientTokenBruteThreshold: BRUTE_THRESHOLD,
      clientTokenCooldownMs: COOLDOWN_MS,
      nowFn: () => clock,
    });
    await driveToThreshold(guard, IP_A);

    clock = T0 + COOLDOWN_MS;
    const body = { message: 'cooled-off' };
    const after = mockHttp({ body, headers: buildBadTokenHeaders({ body, ip: IP_A }) });
    let nextCount = 0;
    await guard.middleware(after.req, after.res, () => { nextCount += 1; });
    assert.equal(nextCount, 0);
    assert.equal(after.statusCode, 401);
    assert.deepEqual(after.jsonCalls[0], { code: 401, message: 'Invalid client token' });

    const audits = await readAuditLines(auditFile, BRUTE_THRESHOLD + 1);
    assert.equal(audits[BRUTE_THRESHOLD].reason, 'invalid_client_token');
    assert.notEqual(audits[BRUTE_THRESHOLD].reason, 'client_token_bruteforce');

    // 未注入 clientTokenCooldownMs 时默认 15 分钟：到期前仍 403，到期后不再因旧条目 403
    const auditDefault = path.join(os.tmpdir(), `ai-audit-s334-02b-${process.pid}.ndjson`);
    auditFiles.push(auditDefault);
    applyBaseEnv(auditDefault);
    let clockDefault = T0;
    const guardDefault = createAiGuard({
      jwtSecret: 'test',
      clientTokenBruteThreshold: BRUTE_THRESHOLD,
      nowFn: () => clockDefault,
    });
    await driveToThreshold(guardDefault, IP_A);
    clockDefault = T0 + 15 * 60 * 1000 - 1;
    const during = mockHttp({
      body: { message: 'default-during' },
      headers: buildBadTokenHeaders({ body: { message: 'default-during' }, ip: IP_A }),
    });
    await guardDefault.middleware(during.req, during.res, () => {});
    assert.equal(during.statusCode, 403);
    clockDefault = T0 + 15 * 60 * 1000;
    const expired = mockHttp({
      body: { message: 'default-after' },
      headers: buildBadTokenHeaders({ body: { message: 'default-after' }, ip: IP_A }),
    });
    await guardDefault.middleware(expired.req, expired.res, () => {});
    assert.equal(expired.statusCode, 401);
  });

  it('UT-TOKEN-COOL-03: 同 clientId 的 IP-B 未达阈时仍为 401', async () => {
    const auditFile = path.join(os.tmpdir(), `ai-audit-s334-03-${process.pid}.ndjson`);
    auditFiles.push(auditFile);
    applyBaseEnv(auditFile);
    let clock = T0;
    const guard = createAiGuard({
      jwtSecret: 'test',
      clientTokenBruteThreshold: BRUTE_THRESHOLD,
      clientTokenCooldownMs: COOLDOWN_MS,
      nowFn: () => clock,
    });
    const crossed = await driveToThreshold(guard, IP_A);
    assert.equal(crossed.statusCode, 403);

    const bodyB = { message: 'from-b' };
    const fromB = mockHttp({ body: bodyB, headers: buildBadTokenHeaders({ body: bodyB, ip: IP_B }) });
    let nextB = 0;
    await guard.middleware(fromB.req, fromB.res, () => { nextB += 1; });
    assert.equal(nextB, 0);
    assert.equal(fromB.statusCode, 401);
    assert.deepEqual(fromB.jsonCalls[0], { code: 401, message: 'Invalid client token' });

    const bodyA = { message: 'from-a-still' };
    const fromA = mockHttp({ body: bodyA, headers: buildBadTokenHeaders({ body: bodyA, ip: IP_A }) });
    let nextA = 0;
    await guard.middleware(fromA.req, fromA.res, () => { nextA += 1; });
    assert.equal(nextA, 0);
    assert.equal(fromA.statusCode, 403);

    const audits = await readAuditLines(auditFile, BRUTE_THRESHOLD + 2);
    assert.equal(audits[BRUTE_THRESHOLD].reason, 'invalid_client_token');
    assert.equal(audits[BRUTE_THRESHOLD + 1].reason, 'client_token_bruteforce');
  });
});
