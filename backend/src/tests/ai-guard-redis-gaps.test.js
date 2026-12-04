/**
 * E152：ai-guard.js 历史行覆盖补测（Redis 日配额 adjust 降级链 / 换票 nonce 与来源白名单 / finalize 任务回写与审计失败）。
 * 用例 ID 对齐 docs/test_cases.md §2.63 末尾（UT-BE-COV-19 ~ 21）。
 *
 * 说明：redisQuotaAdjust 未导出。本文件经公开入口驱动：先用全能力假 Redis 让 middleware 预扣放行，
 * 再通过 guard.redis 注入不同能力的假 Redis，由 finalize 的结算（delta / 回补）触发 adjust。
 */
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAiGuard } from '../security/ai-guard.js';

const AUDIT_FILE = path.join(os.tmpdir(), `ai-audit-redis-gaps-${process.pid}.ndjson`);
const CLIENT_ID = 'web';
const CLIENT_SECRET = 'redis-gaps-secret';
const EXCHANGE_PATH = '/api/auth/token';

const ENV_KEYS = [
  'AI_AUDIT_FILE_PATH',
  'AI_REQUIRE_SIGNED_HEADERS',
  'REDIS_URL',
  'AI_CLIENT_CREDENTIALS',
  'AI_ALLOWED_ORIGINS',
  'AI_NONCE_TTL_MS',
  'AI_RATE_LIMIT_CLIENT_PER_MINUTE',
  'AI_RATE_LIMIT_CLIENT_PER_HOUR',
  'AI_RATE_LIMIT_IP_PER_MINUTE',
  'AI_MAX_CONCURRENCY_PER_CLIENT',
  'AI_DAILY_REQUEST_LIMIT_PER_CLIENT',
  'AI_GLOBAL_DAILY_REQUEST_LIMIT',
  'AI_DAILY_TOKEN_LIMIT_PER_CLIENT',
  'AI_GLOBAL_DAILY_TOKEN_LIMIT',
  'AI_MAX_COMPLETION_TOKENS',
  'AI_QUOTA_CONSERVATIVE_COMPLETION_TOKENS',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function applyBaseEnv() {
  process.env.AI_AUDIT_FILE_PATH = AUDIT_FILE;
  process.env.AI_REQUIRE_SIGNED_HEADERS = 'false';
  delete process.env.REDIS_URL;
  process.env.AI_CLIENT_CREDENTIALS = `${CLIENT_ID}:${CLIENT_SECRET}`;
  process.env.AI_ALLOWED_ORIGINS = 'http://localhost,http://127.0.0.1';
  process.env.AI_NONCE_TTL_MS = '50'; // 缩短 nonceCache 定时器，避免挂起进程
  process.env.AI_RATE_LIMIT_CLIENT_PER_MINUTE = '1000';
  process.env.AI_RATE_LIMIT_CLIENT_PER_HOUR = '10000';
  process.env.AI_RATE_LIMIT_IP_PER_MINUTE = '1000';
  process.env.AI_MAX_CONCURRENCY_PER_CLIENT = '50';
  process.env.AI_DAILY_REQUEST_LIMIT_PER_CLIENT = '100000';
  process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT = '100000';
  process.env.AI_DAILY_TOKEN_LIMIT_PER_CLIENT = '100000000';
  process.env.AI_GLOBAL_DAILY_TOKEN_LIMIT = '100000000';
  process.env.AI_MAX_COMPLETION_TOKENS = '4096';
  process.env.AI_QUOTA_CONSERVATIVE_COMPLETION_TOKENS = '400';
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

const sha256Hex = (value) => createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
const hmacHex = (secret, payload) => createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
const nowDayKey = () => new Date().toISOString().slice(0, 10);

/** 全能力内存假 Redis：仅供 middleware 预扣阶段使用（限流 / 并发 / 配额都需要 incr 系）。 */
function createFullRedis() {
  const store = new Map();
  const bump = (key, delta) => {
    const next = (store.get(key) || 0) + delta;
    store.set(key, next);
    return next;
  };
  return {
    store,
    async incr(key) { return bump(key, 1); },
    async incrby(key, delta) { return bump(key, Number(delta)); },
    async decr(key) { return bump(key, -1); },
    async get(key) { return store.has(key) ? String(store.get(key)) : null; },
    async set(key, value) { store.set(key, Number(value) || 0); return 'OK'; },
    async pexpire() { return 1; },
    async pttl() { return -1; },
  };
}

/** 构造 middleware / finalize 用的 mock req/res。 */
function mockAiHttp({ missionId, path: reqPath = '/api/chat', body = { message: 'hi there' } } = {}) {
  let statusCode = 200;
  const headers = { origin: 'http://localhost' };
  if (missionId) headers['x-maf-mission-id'] = missionId;
  const req = {
    method: 'POST',
    path: reqPath,
    body,
    headers,
    user: { clientId: CLIENT_ID },
    ip: '127.0.0.1',
    header(name) {
      const key = String(name).toLowerCase();
      if (key === 'x-request-id') return 'req-redis-gaps';
      return this.headers[key] || '';
    },
  };
  const res = {
    json() { return this; },
    status(code) { statusCode = code; return this; },
    setHeader() {},
    getHeader(name) { return name === 'X-Request-Id' ? 'req-redis-gaps' : undefined; },
    once() {},
  };
  return { req, res, get statusCode() { return statusCode; } };
}

/** 让 middleware 在全能力假 Redis 上预扣放行，返回 guard / aiGuard 上下文。 */
async function admit({ dbPool, missionId } = {}) {
  const guard = createAiGuard({ jwtSecret: 'redis-gaps', redis: createFullRedis(), dbPool: dbPool ?? null });
  const http = mockAiHttp({ missionId });
  let nextCalled = 0;
  await guard.middleware(http.req, http.res, () => { nextCalled += 1; });
  assert.equal(nextCalled, 1, '预扣阶段须放行');
  return { guard, ctx: http.req.aiGuard };
}

/** 构造使「实际 token − 预扣 token = delta」的 usage（completion 固定 1，prompt 补足）。 */
const usageForDelta = (projectedTokens, delta) => ({
  prompt_tokens: projectedTokens + delta - 1,
  completion_tokens: 1,
});

/** 窄能力假 Redis：只暴露传入的方法，并记录每次调用。 */
function createNarrowRedis(methods) {
  const calls = [];
  const redis = { calls };
  for (const [name, impl] of Object.entries(methods)) {
    redis[name] = async (...args) => {
      calls.push({ name, args });
      return impl(...args);
    };
  }
  return redis;
}

describe('E152 / UT-BE-COV-19: Redis 日配额 adjust 降级链', () => {
  beforeEach(applyBaseEnv);
  afterEach(() => {
    restoreEnv();
    try { fs.unlinkSync(AUDIT_FILE); } catch { /* ignore */ }
  });

  /** 只统计针对某一类配额键（q:gtok / q:ctok）的调用。 */
  const callsOn = (redis, name, keyPart) => redis.calls.filter((c) => c.name === name && String(c.args[0]).includes(keyPart));

  it('UT-BE-COV-19: A 仅 incrby → 以 (key, amount) 调用，不走其它方法', async () => {
    const { guard, ctx } = await admit();
    const redis = createNarrowRedis({ incrby: (_key, amount) => 100 + Number(amount) });
    guard.redis = redis;
    await ctx.finalize({ status: 'ok', upstreamReached: true, usage: usageForDelta(ctx.projectedTokens, 7) });

    for (const part of ['q:gtok:', 'q:ctok:']) {
      const calls = callsOn(redis, 'incrby', part);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].args[1], 7);
      assert.ok(String(calls[0].args[0]).includes(nowDayKey()));
    }
    assert.equal(redis.calls.length, 2);
  });

  it('UT-BE-COV-19: B 仅 get+set → set(key, String(Math.max(0, current+amount)))，不写负数', async () => {
    const { guard, ctx } = await admit();
    const store = new Map();
    const redis = createNarrowRedis({
      get: (key) => store.get(key) ?? '10',
      set: (key, value) => { store.set(key, value); return 'OK'; },
    });
    guard.redis = redis;

    // 增量 +5：10 + 5 = 15
    await ctx.finalize({ status: 'ok', upstreamReached: true, usage: usageForDelta(ctx.projectedTokens, 5) });
    const sets = redis.calls.filter((c) => c.name === 'set');
    assert.equal(sets.length, 2);
    for (const call of sets) assert.equal(call.args[1], '15');
    assert.equal(redis.calls.filter((c) => c.name === 'get').length, 2);

    // 增量 −20（另一请求，库中当前值 10）：10 − 20 < 0 → 钳制为 '0'
    const second = await admit();
    const redis2 = createNarrowRedis({ get: () => '10', set: () => 'OK' });
    second.guard.redis = redis2;
    await second.ctx.finalize({
      status: 'ok',
      upstreamReached: true,
      usage: usageForDelta(second.ctx.projectedTokens, -20),
    });
    for (const call of redis2.calls.filter((c) => c.name === 'set')) {
      assert.equal(call.args[1], '0');
      assert.ok(Number(call.args[1]) >= 0);
    }
  });

  it('UT-BE-COV-19: C 仅 incr（amount=3）→ 每键恰循环 incr 3 次，D 仅 decr（amount=-2）→ 每键恰 decr 2 次', async () => {
    const { guard, ctx } = await admit();
    const counters = new Map();
    const incrOnly = createNarrowRedis({
      incr: (key) => {
        const next = (counters.get(key) || 0) + 1;
        counters.set(key, next);
        return next;
      },
    });
    guard.redis = incrOnly;
    await ctx.finalize({ status: 'ok', upstreamReached: true, usage: usageForDelta(ctx.projectedTokens, 3) });
    assert.equal(callsOn(incrOnly, 'incr', 'q:gtok:').length, 3);
    assert.equal(callsOn(incrOnly, 'incr', 'q:ctok:').length, 3);
    for (const [key, value] of counters) assert.equal(value, 3, `${key} 最终返回值须为最后一次 incr 的结果`);

    const second = await admit();
    const decrOnly = createNarrowRedis({ decr: () => 5 });
    second.guard.redis = decrOnly;
    await second.ctx.finalize({
      status: 'ok',
      upstreamReached: true,
      usage: usageForDelta(second.ctx.projectedTokens, -2),
    });
    assert.equal(callsOn(decrOnly, 'decr', 'q:gtok:').length, 2);
    assert.equal(callsOn(decrOnly, 'decr', 'q:ctok:').length, 2);
  });

  it('UT-BE-COV-19: E 无任何可用方法 → 抛出固定错误信息', async () => {
    const { guard, ctx } = await admit();
    guard.redis = {};
    await assert.rejects(
      ctx.finalize({ status: 'ok', upstreamReached: true, usage: usageForDelta(ctx.projectedTokens, 4) }),
      (error) => {
        assert.equal(error.message, 'redis quota adjust requires incr/incrby/decr or get+set');
        return true;
      },
    );
  });

  it('UT-BE-COV-19: F incr 后计数为负 → 有 set 时置 "0" 并返回 0（不留负数）', async () => {
    const { guard, ctx } = await admit();
    const redis = createNarrowRedis({ incr: () => -5, set: () => 'OK' });
    guard.redis = redis;
    await ctx.finalize({ status: 'ok', upstreamReached: true, usage: usageForDelta(ctx.projectedTokens, 3) });
    for (const part of ['q:gtok:', 'q:ctok:']) {
      const sets = callsOn(redis, 'set', part);
      assert.equal(sets.length, 1);
      assert.equal(sets[0].args[1], '0');
    }
  });

  it('UT-BE-COV-19: F 补充：计数为负且无 set → incrby 补正；仅 incr → 循环 incr 至非负', async () => {
    const withIncrby = await admit();
    const incrbyRedis = createNarrowRedis({ incrby: (_key, amount) => (Number(amount) > 0 ? -2 : 0) });
    withIncrby.guard.redis = incrbyRedis;
    await withIncrby.ctx.finalize({
      status: 'ok',
      upstreamReached: true,
      usage: usageForDelta(withIncrby.ctx.projectedTokens, 6),
    });
    const gtokCalls = callsOn(incrbyRedis, 'incrby', 'q:gtok:');
    assert.deepEqual(gtokCalls.map((c) => c.args[1]), [6, 2], '先 +6 得 -2，再 incrby(key, 2) 补回 0');

    const withIncr = await admit();
    let value = -3;
    const incrRedis = createNarrowRedis({
      incr: () => {
        value += 1;
        return value;
      },
    });
    // 单次 +2：两次 incr 后 value 恰为 -1 → 仍为负 → 继续 incr 到 0 为止
    withIncr.guard.redis = incrRedis;
    await withIncr.ctx.finalize({
      status: 'ok',
      upstreamReached: true,
      usage: usageForDelta(withIncr.ctx.projectedTokens, 2),
    });
    assert.ok(value >= -3 + 2, 'incr 至少循环 delta 次');
    assert.ok(incrRedis.calls.length >= 2);
  });
});

/** 构造合法换票 body（与 ai-guard-token-exchange.test.js 同协议）。 */
function buildExchange({ clientId = CLIENT_ID, nonce = randomUUID() } = {}) {
  const ts = String(Date.now());
  const bodyHash = sha256Hex(JSON.stringify({ clientId, ts, nonce }));
  const signature = hmacHex(CLIENT_SECRET, `${ts}.${nonce}.POST.${EXCHANGE_PATH}.${bodyHash}`);
  return { clientId, ts, nonce, signature, bodyHash };
}

/** mock exchangeToken 的 req/res。 */
function mockExchange(body, origin) {
  const out = { status: 200, json: undefined };
  const headers = origin === undefined ? {} : { origin };
  const req = { path: EXCHANGE_PATH, body, headers, header(name) { return this.headers[String(name).toLowerCase()]; } };
  const res = {
    status(code) { out.status = code; return this; },
    json(payload) { out.json = payload; return this; },
  };
  return { req, res, out };
}

describe('E152 / UT-BE-COV-20: 换票 Redis nonce 重放与来源白名单边界', () => {
  beforeEach(applyBaseEnv);
  afterEach(restoreEnv);

  it('UT-BE-COV-20: A/B nonce 首次放行、同 nonce 重放 401，set 参数含 PX/ttl/NX', async () => {
    const seen = new Set();
    const setCalls = [];
    const redis = {
      async set(...args) {
        setCalls.push(args);
        if (seen.has(args[0])) return null;
        seen.add(args[0]);
        return 'OK';
      },
    };
    const guard = createAiGuard({ jwtSecret: 'redis-gaps', redis });
    const body = buildExchange();

    const first = mockExchange(body, 'http://localhost');
    await guard.exchangeToken(first.req, first.res);
    assert.notEqual(first.out.json?.message, 'Replay blocked');
    assert.equal(first.out.status, 200);
    assert.equal(first.out.json.code, 0);

    const second = mockExchange(body, 'http://localhost');
    await guard.exchangeToken(second.req, second.res);
    assert.equal(second.out.status, 401);
    assert.deepEqual(second.out.json, { code: 401, message: 'Replay blocked' });

    assert.equal(setCalls.length, 2);
    assert.deepEqual(setCalls[0], [`nonce:${CLIENT_ID}:${body.nonce}`, '1', 'PX', guard.config.nonceTtlMs, 'NX']);
  });

  it('UT-BE-COV-20: C Origin 端口与规则端口不同 → 403；同端口放行', async () => {
    process.env.AI_ALLOWED_ORIGINS = 'http://localhost:3000';
    const redis = { set: async () => 'OK' };
    const guard = createAiGuard({ jwtSecret: 'redis-gaps', redis });

    const blocked = mockExchange(buildExchange(), 'http://localhost:4000');
    await guard.exchangeToken(blocked.req, blocked.res);
    assert.equal(blocked.out.status, 403);
    assert.deepEqual(blocked.out.json, { code: 403, message: 'Origin not allowed' });

    const allowed = mockExchange(buildExchange(), 'http://localhost:3000');
    await guard.exchangeToken(allowed.req, allowed.res);
    assert.equal(allowed.out.status, 200);
    assert.equal(allowed.out.json.code, 0);
  });

  it('UT-BE-COV-20: D 规则无端口或端口为 * → 任意端口放行', async () => {
    for (const rule of ['http://localhost', 'http://localhost:*']) {
      process.env.AI_ALLOWED_ORIGINS = rule;
      const guard = createAiGuard({ jwtSecret: 'redis-gaps', redis: { set: async () => 'OK' } });
      for (const origin of ['http://localhost:1', 'http://localhost:65535', 'http://localhost']) {
        const http = mockExchange(buildExchange(), origin);
        await guard.exchangeToken(http.req, http.res);
        assert.equal(http.out.status, 200, `${rule} 应放行 ${origin}`);
        assert.equal(http.out.json.code, 0);
      }
      // 协议或主机不同仍须拒绝
      for (const origin of ['https://localhost', 'http://example.com']) {
        const http = mockExchange(buildExchange(), origin);
        await guard.exchangeToken(http.req, http.res);
        assert.equal(http.out.status, 403, `${rule} 应拒绝 ${origin}`);
      }
    }
  });

  it('UT-BE-COV-20: E Origin 为非法 URL 字符串 → 403，不抛未捕获异常', async () => {
    const guard = createAiGuard({ jwtSecret: 'redis-gaps', redis: { set: async () => 'OK' } });
    for (const origin of ['not a url', '://bad', 'http//localhost']) {
      const http = mockExchange(buildExchange(), origin);
      await assert.doesNotReject(guard.exchangeToken(http.req, http.res));
      assert.equal(http.out.status, 403, origin);
      assert.deepEqual(http.out.json, { code: 403, message: 'Origin not allowed' });
    }
  });
});

/**
 * 假 dbPool：按 SQL 分流。
 * - 配额 / 限额查询（COUNT / ai_clients）返回宽松值；
 * - UPDATE maf_mission_audits 与 INSERT ai_audit_logs 记录并可按开关抛错。
 */
function createFakeDbPool({ failUpdate = false, failInsert = false } = {}) {
  const updates = [];
  const inserts = [];
  const state = { failUpdate, failInsert };
  const pool = {
    state,
    updates,
    inserts,
    async withConnection(fn) {
      const db = {
        async get(sql) {
          if (String(sql).includes('ai_audit_logs')) return { request_count: 0, token_sum: 0 };
          return { daily_token_limit: 100000000, daily_request_limit: 100000 };
        },
        async run(sql, params) {
          const text = String(sql);
          if (text.includes('UPDATE maf_mission_audits')) {
            updates.push(params);
            if (state.failUpdate) throw new Error('update boom');
            return { changes: 1 };
          }
          if (text.includes('INSERT INTO ai_audit_logs')) {
            inserts.push(params);
            if (state.failInsert) throw new Error('insert boom');
            return { changes: 1 };
          }
          return { changes: 0 };
        },
      };
      return fn(db);
    },
  };
  return pool;
}

/** 轮询等待条件成立（用于等待 fire-and-forget 的异步写库）。 */
async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('waitFor 超时');
}

const readAuditFile = () => (fs.existsSync(AUDIT_FILE)
  ? fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  : []);

describe('E152 / UT-BE-COV-21: finalize 任务 token 回写与审计失败容错', () => {
  beforeEach(applyBaseEnv);
  afterEach(() => {
    restoreEnv();
    mock.restoreAll();
    try { fs.unlinkSync(AUDIT_FILE); } catch { /* ignore */ }
  });

  it('UT-BE-COV-21: A updateMissionTokens 正常 → 以 (m1, totalTokens) 恰调用 1 次，数值与审计一致', async () => {
    const pool = createFakeDbPool();
    const { guard, ctx } = await admit({ dbPool: pool, missionId: 'm1' });
    await ctx.finalize({ status: 'ok', reason: 'stream_done', usage: { prompt_tokens: 10, completion_tokens: 5 } });
    await waitFor(() => pool.updates.length >= 1);
    await guard.flushAudit();

    assert.equal(pool.updates.length, 1);
    assert.deepEqual(pool.updates[0], [15, 'm1']);
    const audits = readAuditFile();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].totalTokens, 15);
  });

  it('UT-BE-COV-21: B 回写 reject → console.error 含固定前缀，请求仍正常收口', async () => {
    const errorSpy = mock.method(console, 'error', () => {});
    const pool = createFakeDbPool({ failUpdate: true });
    const { guard, ctx } = await admit({ dbPool: pool, missionId: 'm1' });
    await assert.doesNotReject(
      ctx.finalize({ status: 'ok', reason: 'stream_done', usage: { prompt_tokens: 10, completion_tokens: 5 } }),
    );
    await waitFor(() => errorSpy.mock.calls.some((c) => String(c.arguments[0]).includes('[ai-guard] Failed to update mission tokens:')));
    await guard.flushAudit();

    const call = errorSpy.mock.calls.find((c) => String(c.arguments[0]).includes('[ai-guard] Failed to update mission tokens:'));
    assert.equal(call.arguments[1], 'update boom');
    // 审计照常落盘 → 收口完成
    assert.equal(readAuditFile().length, 1);
  });

  it('UT-BE-COV-21: C SQL 审计写入抛错 → console.error 含固定前缀，后续审计仍可继续入队', async () => {
    const errorSpy = mock.method(console, 'error', () => {});
    const pool = createFakeDbPool({ failInsert: true });
    const { guard, ctx } = await admit({ dbPool: pool });
    await assert.doesNotReject(ctx.finalize({ status: 'ok', reason: 'stream_done', completionText: 'abcd' }));
    await waitFor(() => errorSpy.mock.calls.some((c) => String(c.arguments[0]).includes('[ai-guard] SQL audit failed:')));
    const failedCall = errorSpy.mock.calls.find((c) => String(c.arguments[0]).includes('[ai-guard] SQL audit failed:'));
    assert.equal(failedCall.arguments[1], 'insert boom');

    // 失败后恢复：新请求的审计仍能入队，NDJSON 与 SQL 都继续写
    pool.state.failInsert = false;
    const http = mockAiHttp();
    await guard.middleware(http.req, http.res, () => {});
    const insertsBefore = pool.inserts.length;
    await assert.doesNotReject(http.req.aiGuard.finalize({ status: 'ok', reason: 'stream_done', completionText: 'efgh' }));
    await assert.doesNotReject(guard.flushAudit());
    await waitFor(() => pool.inserts.length > insertsBefore);
    assert.equal(readAuditFile().length, 2);
  });

  it('UT-BE-COV-21: D 无 missionId → 不回写任务 token', async () => {
    const pool = createFakeDbPool();
    const { guard, ctx } = await admit({ dbPool: pool });
    await ctx.finalize({ status: 'ok', reason: 'stream_done', usage: { prompt_tokens: 10, completion_tokens: 5 } });
    await guard.flushAudit();
    await waitFor(() => pool.inserts.length >= 1);
    assert.equal(pool.updates.length, 0);
  });
});
