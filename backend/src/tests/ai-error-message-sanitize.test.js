/**
 * S338：AI 路由 5xx / chat SSE 错误不再回传内部异常原文。
 * 用例 ID 对齐 docs/test_cases.md 第 3–4 章 AC-ANSWER-13 / AC-CHAT-11 / AC-CHAT-12 / AC-ERR-01。
 */
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import {
  TEST_AUDIT_PATH,
  TEST_DB_PATH,
  configureRouteTestEnv,
  createRouteResponse,
  invokeRoute,
  makeTestToken,
  readAuditLines,
  restoreTestEnv,
  saveTestEnv,
  seedPromptBudgetDatabase,
} from './prompt-budget-route-helpers.js';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { getProblemDetailById, upsertProblemDetail } from '../db/problem-detail-repo.js';
import { initMafSchema } from '../db/maf-repo.js';
import {
  resetUpstreamRetryForTests,
  setUpstreamRetryForTests,
} from '../upstream-retry.js';
import {
  resetUpstreamCircuitForTests,
  setUpstreamCircuitForTests,
} from '../upstream-circuit.js';

const UNIQUE_MARKER = `S338-LEAK-${process.pid}-do-not-return`;
const PRE_ANSWER = 'PRE-S338-OLD-ANSWER';
const SSE_IDLE_TIMEOUT_MS = '40';

const savedEnv = saveTestEnv();
const savedIdleTimeout = process.env.AI_SSE_IDLE_TIMEOUT_MS;
let app;
let pool;
let originalFetch;
/** @type {'ok' | 'throw-marker' | 'hang-after-first'} */
let fetchMode = 'ok';
/** @type {ReadableStreamDefaultController | null} */
let hangController = null;

const OK_JSON = JSON.stringify({
  summary: 's338-ok',
  keyPoints: ['k'],
  nextStep: 'n',
});

/** 安装可切换失败形态的上游 fetch 桩，不访问真实网络。 */
function installFetchStub() {
  originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  globalThis.fetch = async (_url, init = {}) => {
    if (fetchMode === 'throw-marker') {
      throw new Error(UNIQUE_MARKER);
    }
    const request = JSON.parse(String(init.body || '{}'));
    if (request.stream) {
      if (fetchMode === 'hang-after-first') {
        const first = `data: ${JSON.stringify({
          id: 'chatcmpl-s338',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }],
        })}\n\n`;
        const body = new ReadableStream({
          start(controller) {
            hangController = controller;
            controller.enqueue(encoder.encode(first));
          },
          cancel() {
            hangController = null;
          },
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      const events = [
        `data: ${JSON.stringify({
          id: 'chatcmpl-s338',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { role: 'assistant', content: 'hello' }, finish_reason: null }],
        })}\n\n`,
        `data: ${JSON.stringify({
          id: 'chatcmpl-s338',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        })}\n\n`,
        'data: [DONE]\n\n',
      ];
      const body = new ReadableStream({
        start(controller) {
          for (const event of events) controller.enqueue(encoder.encode(event));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    return new Response(JSON.stringify({
      id: 'chatcmpl-s338',
      object: 'chat.completion',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: OK_JSON },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

function closeHangStream() {
  if (!hangController) return;
  try { hangController.close(); } catch { /* 流可能已被取消 */ }
  hangController = null;
}

function sseWrites(response) {
  return response.callOrder.filter((entry) => entry.op === 'write').map((entry) => entry.data).join('');
}

function sseEvents(response) {
  return response.callOrder
    .filter((entry) => entry.op === 'write')
    .map((entry) => JSON.parse(entry.data.slice('data: '.length)));
}

function jsonPayload(response) {
  return response.callOrder.find((entry) => entry.op === 'json')?.payload;
}

function jsonBodyText(response) {
  return JSON.stringify(jsonPayload(response) ?? {});
}

/** 通过 app.handle 发 GET，用于兜底 500 / 4xx 文案断言。 */
function invokeGet(route, { token = makeTestToken(), omitAuth = false } = {}) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    req.method = 'GET';
    req.url = route;
    req.path = route.split('?')[0];
    req.originalUrl = route;
    req.headers = {
      'x-request-id': `s338-${process.pid}`,
      'x-forwarded-for': '127.0.0.1',
    };
    if (!omitAuth) req.headers.authorization = `Bearer ${token}`;
    req.socket = { remoteAddress: '127.0.0.1' };
    req.ip = '127.0.0.1';
    req.header = function header(name) {
      return this.headers[String(name).toLowerCase()];
    };
    req.on = function on(event, listener) {
      if (event === 'close') return this;
      return Readable.prototype.on.call(this, event, listener);
    };
    req.once = function once(event, listener) {
      if (event === 'close') return this;
      return Readable.prototype.once.call(this, event, listener);
    };
    const res = createRouteResponse(resolve);
    app.handle(req, res, (error) => {
      if (error) reject(error);
      else if (!res.ended) resolve(res);
    });
  });
}

/** 投递非法 JSON，走 body-parser 的 <500 兜底。 */
function invokeInvalidJson(route) {
  return new Promise((resolve, reject) => {
    const payload = '{bad';
    const req = Readable.from([payload]);
    req.method = 'POST';
    req.url = route;
    req.path = route;
    req.originalUrl = route;
    req.headers = {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(payload)),
      'x-request-id': `s338-${process.pid}`,
      'x-forwarded-for': '127.0.0.1',
    };
    req.socket = { remoteAddress: '127.0.0.1' };
    req.ip = '127.0.0.1';
    req.header = function header(name) {
      return this.headers[String(name).toLowerCase()];
    };
    req.on = function on(event, listener) {
      if (event === 'close') return this;
      return Readable.prototype.on.call(this, event, listener);
    };
    req.once = function once(event, listener) {
      if (event === 'close') return this;
      return Readable.prototype.once.call(this, event, listener);
    };
    const res = createRouteResponse(resolve);
    app.handle(req, res, (error) => {
      if (error) reject(error);
      else if (!res.ended) resolve(res);
    });
  });
}

describe('S338: AI 5xx / SSE 错误不回传异常原文', () => {
  before(async () => {
    configureRouteTestEnv();
    process.env.AI_SSE_IDLE_TIMEOUT_MS = SSE_IDLE_TIMEOUT_MS;
    await seedPromptBudgetDatabase();
    pool = createSqlitePool({ filename: TEST_DB_PATH });
    ({ app } = await import('../server-express.js'));
    installFetchStub();
    setUpstreamRetryForTests({ jitterMs: [0, 0], sleep: async () => {} });
  });

  beforeEach(async () => {
    fetchMode = 'ok';
    closeHangStream();
    resetUpstreamRetryForTests();
    setUpstreamRetryForTests({ jitterMs: [0, 0], sleep: async () => {} });
    resetUpstreamCircuitForTests();
    if (app?.aiGuard?.flushAudit) await app.aiGuard.flushAudit();
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    process.env.OPENAI_API_KEY = 'sk-prompt-budget-test';
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: PRE_ANSWER,
    });
    await initMafSchema(pool);
  });

  after(async () => {
    closeHangStream();
    resetUpstreamRetryForTests();
    resetUpstreamCircuitForTests();
    globalThis.fetch = originalFetch;
    restoreTestEnv(savedEnv);
    if (savedIdleTimeout === undefined) delete process.env.AI_SSE_IDLE_TIMEOUT_MS;
    else process.env.AI_SSE_IDLE_TIMEOUT_MS = savedIdleTimeout;
    if (pool) await pool.closeAll();
    for (const suffix of ['', '-shm', '-wal']) {
      try { fs.unlinkSync(`${TEST_DB_PATH}${suffix}`); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
  });

  it('AC-CHAT-11: 上游抛出带标记串的异常时 SSE 只回固定暂不可用文案', async () => {
    fetchMode = 'throw-marker';
    const errorSpy = mock.method(console, 'error', () => {});
    try {
      const response = await invokeRoute(app, '/api/chat', { message: '请解释缓存穿透' });
      const body = sseWrites(response);
      const events = sseEvents(response);

      assert.equal(body.includes(UNIQUE_MARKER), false);
      assert.equal(events.some((event) => event.type === 'delta'), false);
      assert.equal(events.some((event) => event.type === 'done'), false);
      const errorEvent = events.find((event) => event.type === 'error');
      assert.ok(errorEvent);
      assert.equal(errorEvent.message, 'AI service temporarily unavailable');
      assert.deepEqual(Object.keys(errorEvent).sort(), ['message', 'type']);

      const [audit] = await readAuditLines(1);
      assert.equal(audit.reason, 'server_error');

      const logged = errorSpy.mock.calls.map((call) => call.arguments.map((arg) => (
        arg instanceof Error ? `${arg.message}\n${arg.stack || ''}` : String(arg)
      )).join(' ')).join('\n');
      assert.match(logged, /\[prompt-budget-\d+\]/);
      assert.equal(errorSpy.mock.callCount() >= 1, true);
    } finally {
      errorSpy.mock.restore();
    }

    fetchMode = 'ok';
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    const retry = await invokeRoute(app, '/api/chat', { message: '再问一次缓存穿透' });
    assert.equal(sseEvents(retry).some((event) => event.type === 'done'), true);
  });

  it('AC-CHAT-12: 回复空闲超时仍返回 Stream idle timeout', async () => {
    fetchMode = 'hang-after-first';
    const response = await invokeRoute(app, '/api/chat', { message: '请解释缓存击穿' });
    closeHangStream();
    const events = sseEvents(response);
    const errorEvent = events.find((event) => event.type === 'error');
    assert.ok(errorEvent);
    assert.equal(errorEvent.message, 'Stream idle timeout');
    assert.equal(sseWrites(response).includes('AI service temporarily unavailable'), false);

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'sse_idle_timeout');
  });

  it('AC-ANSWER-13: generate 服务出错时 500 只回固定暂不可用且不改原解析', async () => {
    fetchMode = 'throw-marker';
    const errorSpy = mock.method(console, 'error', () => {});
    try {
      const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
      assert.equal(response.statusCode, 500);
      const json = jsonPayload(response);
      assert.equal(json.code, 500);
      assert.equal(json.message, 'AI service temporarily unavailable');
      assert.equal(jsonBodyText(response).includes(UNIQUE_MARKER), false);

      const detail = await getProblemDetailById(pool, 42);
      assert.equal(detail.answer, PRE_ANSWER);

      const [audit] = await readAuditLines(1);
      assert.equal(audit.reason, 'server_error');

      const logged = errorSpy.mock.calls.map((call) => call.arguments.map((arg) => (
        arg instanceof Error ? `${arg.message}\n${arg.stack || ''}` : String(arg)
      )).join(' ')).join('\n');
      assert.match(logged, /\[prompt-budget-\d+\]/);
    } finally {
      errorSpy.mock.restore();
    }
  });

  it('AC-ERR-01: 全局 500 兜底不回传异常原文', async () => {
    await invokeRoute(app, '/api/problems/42/answer/generate', {});
    await pool.withConnection((db) => db.run('DROP TABLE maf_mission_audits'));
    const errorSpy = mock.method(console, 'error', () => {});
    try {
      const response = await invokeGet('/api/maf/missions');
      assert.equal(response.statusCode, 500);
      const json = jsonPayload(response);
      assert.equal(json.code, 500);
      assert.equal(json.message, 'Internal Server Error');
      const text = jsonBodyText(response);
      assert.equal(text.includes('maf_mission_audits'), false);
      assert.equal(/no such table/i.test(text), false);
      assert.equal(errorSpy.mock.callCount() >= 1, true);
    } finally {
      errorSpy.mock.restore();
      await initMafSchema(pool);
    }
  });

  it('明确 4xx、熔断与既有 SSE 早退文案逐字不变', async () => {
    delete process.env.OPENAI_API_KEY;
    const missingKeyChat = await invokeRoute(app, '/api/chat', { message: 'hello' });
    assert.equal(
      sseWrites(missingKeyChat).includes('data: {"type":"error","message":"OPENAI_API_KEY is required"}\n\n'),
      true,
    );
    const [missingKeyChatAudit] = await readAuditLines(1);
    assert.equal(missingKeyChatAudit.reason, 'missing_api_key');

    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    const missingKeyGen = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(missingKeyGen.statusCode, 400);
    assert.equal(jsonPayload(missingKeyGen).message, 'OPENAI_API_KEY is required');

    process.env.OPENAI_API_KEY = 'sk-prompt-budget-test';
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    const empty = await invokeRoute(app, '/api/chat', { message: '   ' });
    assert.equal(
      sseWrites(empty).includes('data: {"type":"error","message":"Empty message"}\n\n'),
      true,
    );
    const [emptyAudit] = await readAuditLines(1);
    assert.equal(emptyAudit.reason, 'empty_message');

    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    const savedMaxChars = process.env.AI_PROMPT_MAX_CHARS;
    process.env.AI_PROMPT_MAX_CHARS = '10';
    try {
      const budget = await invokeRoute(app, '/api/chat', { message: '请解释缓存穿透' });
      assert.equal(
        sseWrites(budget).includes(
          'data: {"type":"error","message":"Prompt budget maxChars is smaller than system and question reserved length"}\n\n',
        ),
        true,
      );
      const budgetGen = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
      assert.equal(budgetGen.statusCode, 500);
      assert.equal(
        jsonPayload(budgetGen).message,
        'Prompt budget maxChars is smaller than system and question reserved length',
      );
    } finally {
      if (savedMaxChars === undefined) delete process.env.AI_PROMPT_MAX_CHARS;
      else process.env.AI_PROMPT_MAX_CHARS = savedMaxChars;
    }

    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    setUpstreamCircuitForTests({
      failureThreshold: 1,
      openDurationMs: 60_000,
      consecutiveFailures: 1,
    });
    const circuitGen = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(circuitGen.statusCode, 503);
    assert.equal(jsonPayload(circuitGen).reason, 'circuit_open');
    assert.equal(jsonPayload(circuitGen).message, 'Upstream circuit is open');

    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    const circuitChat = await invokeRoute(app, '/api/chat', { message: 'circuit-open-chat' });
    const circuitEvent = sseEvents(circuitChat).find((event) => event.type === 'error');
    assert.equal(circuitEvent.reason, 'circuit_open');
    assert.equal(circuitEvent.message, 'Upstream circuit is open');

    resetUpstreamCircuitForTests();
    const notFound = await invokeRoute(app, '/api/problems/9999/answer/generate', { force: true });
    assert.equal(notFound.statusCode, 404);
    assert.equal(jsonPayload(notFound).message, 'Problem not found');

    const unauth = await invokeGet('/api/maf/missions', { omitAuth: true });
    assert.equal(unauth.statusCode, 401);
    assert.equal(jsonPayload(unauth).message, 'Authentication required');

    const badToken = await invokeGet('/api/maf/missions', { token: 'not-a-jwt' });
    assert.equal(badToken.statusCode, 403);
    assert.equal(jsonPayload(badToken).message, 'Invalid or expired token');

    const badJson = await invokeInvalidJson('/api/auth/register');
    assert.equal(badJson.statusCode, 400);
    assert.equal(typeof jsonPayload(badJson).message, 'string');
    assert.ok(jsonPayload(badJson).message.length > 0);
    assert.notEqual(jsonPayload(badJson).message, 'Internal Server Error');
  });
});
