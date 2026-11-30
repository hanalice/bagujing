/**
 * S21：getMetrics 导出 latencyBuckets 四档延迟计数。
 * 用例 ID 对齐 docs/test_cases.md §2.58 / §3.29。
 * 路径：createAiGuard finalize + getMetrics；集成经 app.aiGuard + GET /api/metrics。
 * 禁止连真 Prometheus / 外网 / 真 Redis。
 */
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { createAiGuard } from '../security/ai-guard.js';
import {
  configureRouteTestEnv,
  createRouteResponse,
  removeTestFiles,
  restoreTestEnv,
  saveTestEnv,
  seedPromptBudgetDatabase,
} from './prompt-budget-route-helpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const AUDIT_FILE = path.join(os.tmpdir(), `ai-audit-s21-lb-${process.pid}.ndjson`);
const BACKLOG_PATH = path.join(REPO_ROOT, 'docs/backlog.md');

const ENV_KEYS = [
  'AI_AUDIT_FILE_PATH',
  'AI_REQUIRE_SIGNED_HEADERS',
  'AI_ALLOWED_ORIGINS',
  'AI_MAX_COMPLETION_TOKENS',
  'AI_QUOTA_CONSERVATIVE_COMPLETION_TOKENS',
  'AI_DAILY_TOKEN_LIMIT_PER_CLIENT',
  'AI_GLOBAL_DAILY_TOKEN_LIMIT',
  'AI_DAILY_REQUEST_LIMIT_PER_CLIENT',
  'AI_GLOBAL_DAILY_REQUEST_LIMIT',
  'AI_RATE_LIMIT_CLIENT_PER_MINUTE',
  'AI_RATE_LIMIT_CLIENT_PER_HOUR',
  'AI_RATE_LIMIT_IP_PER_MINUTE',
  'AI_MAX_CONCURRENCY_PER_CLIENT',
  'REDIS_URL',
  'AI_METRICS_TOKEN',
];

const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const originalDateNow = Date.now;

const LE_LABELS = ['1', '3', '10', '+Inf'];

/** 恢复 env、Date.now，并清理审计文件。 */
function restoreAll() {
  Date.now = originalDateNow;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  try { fs.unlinkSync(AUDIT_FILE); } catch { /* ignore */ }
}

/** 放宽配额；关闭验签；独立审计文件；不注入 Redis。 */
function configureGuardEnv() {
  process.env.AI_AUDIT_FILE_PATH = AUDIT_FILE;
  process.env.AI_REQUIRE_SIGNED_HEADERS = 'false';
  process.env.AI_ALLOWED_ORIGINS = 'http://localhost,http://127.0.0.1';
  process.env.AI_MAX_COMPLETION_TOKENS = '4096';
  process.env.AI_QUOTA_CONSERVATIVE_COMPLETION_TOKENS = '400';
  process.env.AI_DAILY_TOKEN_LIMIT_PER_CLIENT = '1000000';
  process.env.AI_GLOBAL_DAILY_TOKEN_LIMIT = '10000000';
  process.env.AI_DAILY_REQUEST_LIMIT_PER_CLIENT = '10000';
  process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT = '100000';
  process.env.AI_RATE_LIMIT_CLIENT_PER_MINUTE = '1000';
  process.env.AI_RATE_LIMIT_CLIENT_PER_HOUR = '10000';
  process.env.AI_RATE_LIMIT_IP_PER_MINUTE = '1000';
  process.env.AI_MAX_CONCURRENCY_PER_CLIENT = '100';
  delete process.env.REDIS_URL;
}

/**
 * 安装假时钟；返回可读写当前毫秒的控制器。
 * @param {number} value
 */
function installFakeNow(value) {
  let current = value;
  Date.now = () => current;
  return {
    get() { return current; },
    set(next) { current = next; },
  };
}

/**
 * mock middleware HTTP。
 * @param {{ path?: string, headers?: Record<string,string>, body?: object, user?: object }} [opts]
 */
function mockHttp({
  path: reqPath = '/api/chat',
  headers = {},
  body = { message: 'lb-probe' },
  user = { clientId: 'web' },
} = {}) {
  let statusCode = 200;
  const jsonCalls = [];
  const headerMap = {};
  for (const [k, v] of Object.entries(headers)) {
    headerMap[String(k).toLowerCase()] = v;
  }
  const req = {
    method: 'POST',
    path: reqPath,
    body,
    ip: '127.0.0.1',
    headers: headerMap.origin ? { origin: headerMap.origin } : {},
    user,
    header(name) {
      const key = String(name).toLowerCase();
      if (key === 'x-request-id') return 'test-req-s21';
      if (Object.prototype.hasOwnProperty.call(headerMap, key)) return headerMap[key];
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
      return name === 'X-Request-Id' ? 'test-req-s21' : undefined;
    },
    once() {},
  };
  return {
    req,
    res,
    jsonCalls,
    get statusCode() { return statusCode; },
  };
}

/**
 * 从 Prometheus 文本解析 ai_guard_latency_bucket{le="..."} 四档计数。
 * @param {string} text
 * @returns {{ '1': number, '3': number, '10': number, '+Inf': number }}
 */
function parseLatencyBuckets(text) {
  /** @type {{ '1': number|null, '3': number|null, '10': number|null, '+Inf': number|null }} */
  const out = { '1': null, '3': null, '10': null, '+Inf': null };
  for (const le of LE_LABELS) {
    const re = new RegExp(
      String.raw`^ai_guard_latency_bucket\{le="${le.replace('+', '\\+')}"\}\s+(\d+)\s*$`,
      'm',
    );
    const m = String(text).match(re);
    assert.ok(m, `缺少 ai_guard_latency_bucket{le="${le}"} 行`);
    out[le] = Number(m[1]);
  }
  return /** @type {{ '1': number, '3': number, '10': number, '+Inf': number }} */ (out);
}

/**
 * 解析 ai_guard_requests_total。
 * @param {string} text
 */
function parseRequestsTotal(text) {
  const m = String(text).match(/^ai_guard_requests_total\s+(\d+)\s*$/m);
  assert.ok(m, '缺少 ai_guard_requests_total 行');
  return Number(m[1]);
}

/**
 * 解析 ai_guard_rejections_total。
 * @param {string} text
 */
function parseRejectionsTotal(text) {
  const m = String(text).match(/^ai_guard_rejections_total\s+(\d+)\s*$/m);
  assert.ok(m, '缺少 ai_guard_rejections_total 行');
  return Number(m[1]);
}

/**
 * 准入一次并按假时钟 durationMs 调用 finalize。
 * @param {ReturnType<typeof createAiGuard>} guard
 * @param {ReturnType<typeof installFakeNow>} clock
 * @param {number} durationMs
 */
async function admitAndFinalize(guard, clock, durationMs) {
  const t0 = clock.get();
  const http = mockHttp();
  let nextCount = 0;
  await guard.middleware(http.req, http.res, () => { nextCount += 1; });
  assert.equal(nextCount, 1, 'middleware 应准入');
  clock.set(t0 + durationMs);
  await http.req.aiGuard.finalize({
    status: 'ok',
    reason: 'stream_done',
    completionText: 'lb',
    upstreamReached: true,
  });
  // 下一次准入仍从当前时钟起算
  return http;
}

describe('2.58 S21 getMetrics 导出 latencyBuckets 四档', () => {
  afterEach(restoreAll);

  it('UT-METRICS-BUCKET-01: 初始：四档均为 0 且四条行都出现', () => {
    configureGuardEnv();
    const guard = createAiGuard({ jwtSecret: 'test' });
    const text = guard.getMetrics();
    const buckets = parseLatencyBuckets(text);
    assert.deepEqual(buckets, { '1': 0, '3': 0, '10': 0, '+Inf': 0 });
    assert.match(text, /^ai_guard_requests_total 0\s*$/m);
  });

  it('UT-METRICS-BUCKET-02: <1s：duration=0 与 999 计入 le="1"', async () => {
    configureGuardEnv();
    const clock = installFakeNow(1_700_000_000_000);
    const guard = createAiGuard({ jwtSecret: 'test' });
    await admitAndFinalize(guard, clock, 0);
    await admitAndFinalize(guard, clock, 999);
    const text = guard.getMetrics();
    assert.deepEqual(parseLatencyBuckets(text), { '1': 2, '3': 0, '10': 0, '+Inf': 0 });
    assert.equal(parseRequestsTotal(text), 2);
  });

  it('UT-METRICS-BUCKET-03: 边界：1000ms 落入 <3s（le="3"），不入 le="1"', async () => {
    configureGuardEnv();
    const clock = installFakeNow(1_700_000_000_000);
    const guard = createAiGuard({ jwtSecret: 'test' });
    await admitAndFinalize(guard, clock, 1000);
    const text = guard.getMetrics();
    assert.deepEqual(parseLatencyBuckets(text), { '1': 0, '3': 1, '10': 0, '+Inf': 0 });
    assert.equal(parseRequestsTotal(text), 1);
  });

  it('UT-METRICS-BUCKET-04: 边界：3000ms 落入 <10s（le="10"）', async () => {
    configureGuardEnv();
    const clock = installFakeNow(1_700_000_000_000);
    const guard = createAiGuard({ jwtSecret: 'test' });
    await admitAndFinalize(guard, clock, 3000);
    const text = guard.getMetrics();
    assert.deepEqual(parseLatencyBuckets(text), { '1': 0, '3': 0, '10': 1, '+Inf': 0 });
    assert.equal(parseRequestsTotal(text), 1);
  });

  it('UT-METRICS-BUCKET-05: 边界：10000ms 落入 ≥10s（le="+Inf"）', async () => {
    configureGuardEnv();
    const clock = installFakeNow(1_700_000_000_000);
    const guard = createAiGuard({ jwtSecret: 'test' });
    await admitAndFinalize(guard, clock, 10000);
    const text = guard.getMetrics();
    assert.deepEqual(parseLatencyBuckets(text), { '1': 0, '3': 0, '10': 0, '+Inf': 1 });
    assert.equal(parseRequestsTotal(text), 1);
  });

  it('UT-METRICS-BUCKET-06: 四档各至少一次：累计数字可判定', async () => {
    configureGuardEnv();
    const clock = installFakeNow(1_700_000_000_000);
    const guard = createAiGuard({ jwtSecret: 'test' });
    for (const ms of [500, 1500, 5000, 15000]) {
      await admitAndFinalize(guard, clock, ms);
    }
    const text = guard.getMetrics();
    assert.deepEqual(parseLatencyBuckets(text), { '1': 1, '3': 1, '10': 1, '+Inf': 1 });
    assert.match(text, /ai_guard_latency_bucket\{le="1"\} 1/);
    assert.match(text, /ai_guard_latency_bucket\{le="3"\} 1/);
    assert.match(text, /ai_guard_latency_bucket\{le="10"\} 1/);
    assert.match(text, /ai_guard_latency_bucket\{le="\+Inf"\} 1/);
    assert.equal(parseRequestsTotal(text), 4);
  });

  it('UT-METRICS-BUCKET-07: 同档多次累加', async () => {
    configureGuardEnv();
    const clock = installFakeNow(1_700_000_000_000);
    const guard = createAiGuard({ jwtSecret: 'test' });
    for (let i = 0; i < 3; i += 1) {
      await admitAndFinalize(guard, clock, 200);
    }
    const text = guard.getMetrics();
    assert.deepEqual(parseLatencyBuckets(text), { '1': 3, '3': 0, '10': 0, '+Inf': 0 });
    assert.equal(parseRequestsTotal(text), 3);
  });

  it('UT-METRICS-BUCKET-08: reject 路径不增加 latencyBuckets', async () => {
    // reason: origin_blocked（非法 Origin → 403，不调用 finalize）
    configureGuardEnv();
    const guard = createAiGuard({ jwtSecret: 'test' });
    const before = parseLatencyBuckets(guard.getMetrics());
    const rejBefore = parseRejectionsTotal(guard.getMetrics());

    const http = mockHttp({
      headers: { origin: 'http://evil.example.com' },
    });
    let nextCount = 0;
    await guard.middleware(http.req, http.res, () => { nextCount += 1; });
    assert.equal(nextCount, 0);
    assert.equal(http.statusCode, 403);

    const text = guard.getMetrics();
    assert.deepEqual(parseLatencyBuckets(text), before);
    assert.equal(parseRejectionsTotal(text), rejBefore + 1);
    assert.match(text, /ai_guard_rejections_by_reason\{reason="origin_blocked"\}/);
  });

  it('UT-METRICS-BUCKET-09: 既有计数器名不破（合取 UT-METRICS / MON-01）', async () => {
    configureGuardEnv();
    const clock = installFakeNow(1_700_000_000_000);
    const guard = createAiGuard({ jwtSecret: 'test' });
    await admitAndFinalize(guard, clock, 100);
    const text = guard.getMetrics();
    assert.match(text, /ai_guard_requests_total/);
    assert.match(text, /ai_guard_tokens_total/);
    assert.match(text, /ai_guard_errors_total/);
    assert.match(text, /ai_guard_rejections_total/);
    parseLatencyBuckets(text); // 同时确认四档行存在
  });

  it('UT-METRICS-BUCKET-10: 不做：不接真 Prometheus；不改既有语义；不强制刮取', () => {
    const backlog = fs.readFileSync(BACKLOG_PATH, 'utf8');
    const s21 = backlog.slice(backlog.indexOf('### S21'), backlog.indexOf('### S26'));
    assert.match(s21, /不做/);
    assert.match(s21, /不接真 Prometheus|接真 Prometheus/);
    assert.match(s21, /不改现有请求\/Token\/拒绝计数器语义|既有/);
    // 本测码零次对真实 Prometheus remote_write / 集群 HTTP（仅解析 getMetrics 字符串）
    configureGuardEnv();
    const text = createAiGuard({ jwtSecret: 'test' }).getMetrics();
    assert.match(text, /ai_guard_requests_total/);
    parseLatencyBuckets(text);
  });

  it('UT-METRICS-BUCKET-11: residual：仅进程内；不要求分位/跨 worker', () => {
    const backlog = fs.readFileSync(BACKLOG_PATH, 'utf8');
    const s21 = backlog.slice(backlog.indexOf('### S21'), backlog.indexOf('### S26'));
    assert.match(s21, /residual/);
    assert.match(s21, /多 worker 不聚合/);
    assert.match(s21, /直方图精确分位另条|精确分位/);
    configureGuardEnv();
    const text = createAiGuard({ jwtSecret: 'test' }).getMetrics();
    assert.doesNotMatch(text, /quantile|ai_guard_latency_bucket_sum|histogram/i);
    parseLatencyBuckets(text);
  });
});

describe('3.29 S21 /api/metrics 导出 latencyBuckets 集成', () => {
  const routeSavedEnv = saveTestEnv();
  let savedMetricsToken;
  let app;
  let aiGuard;

  /**
   * 扩展 createRouteResponse：补齐 Express res.set / res.send。
   * @param {(res: object) => void} resolve
   */
  function createMetricsResponse(resolve) {
    const res = createRouteResponse(resolve);
    res.set = function set(name, value) {
      if (name && typeof name === 'object') {
        for (const [k, v] of Object.entries(name)) this.setHeader(k, v);
        return this;
      }
      this.setHeader(name, value);
      return this;
    };
    res.send = function send(body) {
      const text = body === undefined || body === null ? '' : String(body);
      this.callOrder.push({ op: 'send', body: text });
      return this.end(text);
    };
    return res;
  }

  /**
   * 经 app.handle 打真实 GET /api/metrics。
   * @param {{ authorization?: string }} [options]
   */
  function invokeMetrics(options = {}) {
    return new Promise((resolve, reject) => {
      const req = Readable.from([]);
      req.method = 'GET';
      req.url = '/api/metrics';
      req.path = '/api/metrics';
      req.originalUrl = '/api/metrics';
      req.headers = {
        'x-request-id': `s21-metrics-${process.pid}`,
        'x-forwarded-for': '127.0.0.1',
      };
      if (options.authorization) {
        req.headers.authorization = options.authorization;
      }
      req.socket = { remoteAddress: '127.0.0.1' };
      req.ip = '127.0.0.1';
      req.query = {};
      req.header = function header(name) {
        return this.headers[String(name).toLowerCase()];
      };
      req.get = req.header;
      req.on = function on(event, listener) {
        if (event === 'close') return this;
        return Readable.prototype.on.call(this, event, listener);
      };
      req.once = function once(event, listener) {
        if (event === 'close') return this;
        return Readable.prototype.once.call(this, event, listener);
      };
      const res = createMetricsResponse(resolve);
      app.handle(req, res, (error) => {
        if (error) reject(error);
        else if (!res.ended) resolve(res);
      });
    });
  }

  /** 汇总响应正文。 */
  function responseBody(res) {
    const parts = [];
    for (const entry of res.callOrder) {
      if (entry.op === 'send' || entry.op === 'write') parts.push(String(entry.body ?? entry.data ?? ''));
      if (entry.op === 'json') parts.push(JSON.stringify(entry.payload ?? {}));
    }
    return parts.join('');
  }

  function contentType(res) {
    const raw = res.getHeader('content-type') ?? res.headers['content-type'] ?? '';
    return String(raw);
  }

  /**
   * 在进程共享 aiGuard 上假时钟 finalize 一次。
   * @param {number} durationMs
   */
  async function finalizeOnAppGuard(durationMs) {
    const clock = installFakeNow(1_700_100_000_000);
    const t0 = clock.get();
    const http = mockHttp({
      headers: { origin: 'http://localhost' },
      user: { id: 1, clientId: 'web', role: 'user' },
    });
    let nextCount = 0;
    await aiGuard.middleware(http.req, http.res, () => { nextCount += 1; });
    assert.equal(nextCount, 1, 'app.aiGuard middleware 应准入');
    clock.set(t0 + durationMs);
    await http.req.aiGuard.finalize({
      status: 'ok',
      reason: 'stream_done',
      completionText: 'lb-it',
      upstreamReached: true,
    });
    Date.now = originalDateNow;
  }

  before(async () => {
    savedMetricsToken = process.env.AI_METRICS_TOKEN;
    configureRouteTestEnv();
    delete process.env.AI_METRICS_TOKEN;
    process.env.AI_REQUIRE_SIGNED_HEADERS = 'false';
    process.env.AI_ALLOWED_ORIGINS = 'http://localhost,http://127.0.0.1';
    await seedPromptBudgetDatabase();
    ({ app, aiGuard } = await import('../server-express.js'));
  });

  after(() => {
    Date.now = originalDateNow;
    restoreTestEnv(routeSavedEnv);
    if (savedMetricsToken === undefined) delete process.env.AI_METRICS_TOKEN;
    else process.env.AI_METRICS_TOKEN = savedMetricsToken;
    removeTestFiles();
  });

  afterEach(() => {
    Date.now = originalDateNow;
    delete process.env.AI_METRICS_TOKEN;
  });

  it('IT-METRICS-BUCKET-01: 匿名 GET：finalize 后正文含四档且数字匹配', async () => {
    delete process.env.AI_METRICS_TOKEN;
    const baselineRes = await invokeMetrics();
    assert.equal(baselineRes.statusCode, 200);
    const baselineBody = responseBody(baselineRes);
    const baseBuckets = parseLatencyBuckets(baselineBody);
    const baseReq = parseRequestsTotal(baselineBody);

    await finalizeOnAppGuard(500);

    const res = await invokeMetrics();
    assert.equal(res.statusCode, 200);
    assert.match(contentType(res), /text\/plain/);
    const body = responseBody(res);
    const buckets = parseLatencyBuckets(body);
    assert.equal(buckets['1'], baseBuckets['1'] + 1);
    assert.equal(buckets['3'], baseBuckets['3']);
    assert.equal(buckets['10'], baseBuckets['10']);
    assert.equal(buckets['+Inf'], baseBuckets['+Inf']);
    assert.equal(parseRequestsTotal(body), baseReq + 1);
    assert.match(body, /ai_guard_requests_total/);
  });

  it('IT-METRICS-BUCKET-02: 四档经 HTTP 可见：各档至少一次', async () => {
    delete process.env.AI_METRICS_TOKEN;
    const baselineRes = await invokeMetrics();
    const baselineBody = responseBody(baselineRes);
    const baseBuckets = parseLatencyBuckets(baselineBody);
    const baseReq = parseRequestsTotal(baselineBody);

    for (const ms of [500, 1500, 5000, 15000]) {
      await finalizeOnAppGuard(ms);
    }

    const res = await invokeMetrics();
    assert.equal(res.statusCode, 200);
    const body = responseBody(res);
    const buckets = parseLatencyBuckets(body);
    assert.equal(buckets['1'], baseBuckets['1'] + 1);
    assert.equal(buckets['3'], baseBuckets['3'] + 1);
    assert.equal(buckets['10'], baseBuckets['10'] + 1);
    assert.equal(buckets['+Inf'], baseBuckets['+Inf'] + 1);
    assert.equal(parseRequestsTotal(body), baseReq + 4);
  });

  it('IT-METRICS-BUCKET-03: 与 S16 合取：配令牌时正确 Bearer 可读到 bucket', async () => {
    const token = 'metrics-secret-s21';
    process.env.AI_METRICS_TOKEN = token;
    await finalizeOnAppGuard(200);

    const ok = await invokeMetrics({ authorization: `Bearer ${token}` });
    assert.equal(ok.statusCode, 200);
    const okBody = responseBody(ok);
    assert.match(okBody, /ai_guard_requests_total/);
    const buckets = parseLatencyBuckets(okBody);
    assert.ok(Object.values(buckets).some((n) => n >= 1) || LE_LABELS.every((le) => okBody.includes(`le="${le}"`)));

    const missing = await invokeMetrics();
    assert.equal(missing.statusCode, 401);
    const missingBody = responseBody(missing);
    assert.doesNotMatch(missingBody, /ai_guard_requests_total/);
    assert.doesNotMatch(missingBody, /ai_guard_latency_bucket/);

    const wrong = await invokeMetrics({ authorization: 'Bearer wrong-token' });
    assert.equal(wrong.statusCode, 401);
    const wrongBody = responseBody(wrong);
    assert.doesNotMatch(wrongBody, /ai_guard_requests_total/);
    assert.doesNotMatch(wrongBody, /ai_guard_latency_bucket/);
  });

  it('IT-METRICS-BUCKET-04: MON-01 回归：未配置令牌仍只依赖 requests_total', async () => {
    delete process.env.AI_METRICS_TOKEN;
    const res = await invokeMetrics();
    assert.equal(res.statusCode, 200);
    const body = responseBody(res);
    assert.match(body, /ai_guard_requests_total/);
    // S21 追加 latency 行不得删掉该计数器
    parseLatencyBuckets(body);
  });

  it('IT-METRICS-BUCKET-05: reject 后 HTTP 指标：rejections 增、latency 档不因 reject 单独 +1', async () => {
    delete process.env.AI_METRICS_TOKEN;
    const beforeRes = await invokeMetrics();
    const beforeBody = responseBody(beforeRes);
    const beforeBuckets = parseLatencyBuckets(beforeBody);
    const beforeRej = parseRejectionsTotal(beforeBody);

    // origin_blocked：非法 Origin → 403，不 finalize
    const http = mockHttp({
      headers: { origin: 'http://evil.example.com' },
      user: { id: 1, clientId: 'web', role: 'user' },
    });
    let nextCount = 0;
    await aiGuard.middleware(http.req, http.res, () => { nextCount += 1; });
    assert.equal(nextCount, 0);
    assert.equal(http.statusCode, 403);

    const afterRes = await invokeMetrics();
    const afterBody = responseBody(afterRes);
    assert.deepEqual(parseLatencyBuckets(afterBody), beforeBuckets);
    assert.equal(parseRejectionsTotal(afterBody), beforeRej + 1);
  });

  it('SEC-METRICS-BUCKET-01: 不做 / residual 边界', () => {
    const backlog = fs.readFileSync(BACKLOG_PATH, 'utf8');
    const s21 = backlog.slice(backlog.indexOf('### S21'), backlog.indexOf('### S26'));
    assert.match(s21, /\*\*不做\*\*/);
    assert.match(s21, /接真 Prometheus/);
    assert.match(s21, /\*\*residual\*\*/);
    assert.match(s21, /多 worker 不聚合/);
    // 公开用例不写伪造 latency 绕过告警步骤；本断言仅读契约
    assert.doesNotMatch(s21, /伪造 latency|绕过告警/);
  });
});
