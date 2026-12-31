/**
 * S338：AI 路由 5xx 响应、chat SSE 错误事件与全局兜底 5xx 不回传内部异常原文。
 * 验收 ID 对齐 docs/test_cases.md 第 2–4 章及 AC-ERR-01。
 */
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { inspect } from 'node:util';
import { ChatOpenAI } from '@langchain/openai';
import {
  TEST_AUDIT_PATH,
  configureRouteTestEnv,
  invokeRoute,
  readAuditLines,
  removeTestFiles,
  restoreTestEnv,
  saveTestEnv,
  seedPromptBudgetDatabase,
} from './prompt-budget-route-helpers.js';
import { resetUpstreamCircuitForTests, setUpstreamCircuitForTests } from '../upstream-circuit.js';

const MARKER = 'S338-INTERNAL-LEAK-7f3a9c';
const UNAVAILABLE = 'AI service temporarily unavailable';
const BUDGET_MESSAGE = 'Prompt budget maxChars is smaller than system and question reserved length';
const CHAT_ROUTE = '/api/chat';
const GENERATE_ROUTE = '/api/problems/42/answer/generate';
const REQUEST_ID = `prompt-budget-${process.pid}`;
const LOGIN_BODY = { username: 's338-user', password: ['s338', 'fixture'].join('-') };

const savedEnv = saveTestEnv();
const encoder = new TextEncoder();
let app;
let serverPool;
let originalFetch;
let originalWithConnection;
let configuredKey;
let defaultIdleTimeoutMs;
let errorSpy;
/** @type {(callIndex: number) => Response} */
let nextUpstream;
let upstreamCalls;
/** @type {{ table: string, error: Error } | null} */
let dbFault;

// 构造带唯一标记串的内部异常。
function markedError(extra = {}) {
  return Object.assign(new Error(`internal detail ${MARKER}`), extra);
}

// 构造上游返回的 HTTP 错误响应，错误正文带标记串。
function upstreamHttpError(status) {
  return new Response(JSON.stringify({ error: { message: `upstream detail ${MARKER}` } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// 构造 generate 非流式成功响应。
function upstreamCompletion(content) {
  return new Response(JSON.stringify({
    id: 'chatcmpl-s338',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

// 构造 chat 流式响应：先吐一段正文，再按 ending 决定中途抛错或一直挂起。
function upstreamStream(ending) {
  let sent = false;
  const body = new ReadableStream({
    async pull(controller) {
      if (!sent) {
        sent = true;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          id: 'chatcmpl-s338',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }],
        })}\n\n`));
        return;
      }
      if (ending === 'hang') {
        await new Promise(() => {});
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      controller.error(markedError());
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

// 取出响应中的 JSON 体。
function getJson(response) {
  return response.callOrder.find((entry) => entry.op === 'json')?.payload;
}

// 拼出响应写出的全部 SSE 原文。
function getSseText(response) {
  return response.callOrder.filter((entry) => entry.op === 'write').map((entry) => entry.data).join('');
}

// 把 SSE 原文解析成事件列表。
function getSseEvents(response) {
  return getSseText(response).split('\n\n').filter(Boolean)
    .map((frame) => JSON.parse(frame.slice('data: '.length)));
}

// 取出 SSE 中唯一的 error 事件。
function getSseError(response) {
  const errors = getSseEvents(response).filter((event) => event.type === 'error');
  assert.equal(errors.length, 1);
  return errors[0];
}

// 断言整个响应（含响应头与正文）不含标记串。
function assertNoLeak(response) {
  assert.equal(JSON.stringify(response.callOrder).includes(MARKER), false);
}

// 断言异常原文已连同 requestId 写入服务端 console.error。
function assertLogged() {
  const hit = errorSpy.mock.calls.some(({ arguments: args }) => {
    const text = args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg))).join(' ');
    return text.includes(REQUEST_ID) && text.includes(MARKER);
  });
  assert.equal(hit, true, 'console.error 须同时包含 requestId 与异常原文');
}

// 发起一次请求并返回响应与该次请求产生的审计记录。
async function callAndAudit(route, body) {
  try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* 无文件可忽略 */ }
  const response = await invokeRoute(app, route, body);
  const [audit] = await readAuditLines(1);
  return { response, audit };
}

// 让进程内熔断器进入 open 状态。
function openCircuit() {
  setUpstreamCircuitForTests({ failureThreshold: 1, consecutiveFailures: 1, openDurationMs: 60_000 });
}

describe('S338: 服务端错误不回传内部异常原文', () => {
  before(async () => {
    configureRouteTestEnv();
    configuredKey = process.env.OPENAI_API_KEY;
    await seedPromptBudgetDatabase();
    ({ app } = await import('../server-express.js'));
    defaultIdleTimeoutMs = app.aiGuard.config.sseIdleTimeoutMs;

    // 截获服务端注入 Guard 的连接池，用于按表注入数据库异常。
    const { set } = Object.getOwnPropertyDescriptor(app.aiGuard, 'dbPool');
    Object.defineProperty(app.aiGuard, 'dbPool', {
      set(pool) {
        serverPool = pool;
        set(pool);
      },
    });
    await invokeRoute(app, '/api/auth/login', LOGIN_BODY, { omitAuth: true });
    originalWithConnection = serverPool.withConnection;
    serverPool.withConnection = (fn) => originalWithConnection((db) => {
      if (!dbFault) return fn(db);
      const guard = (method) => (sql, params) => (
        dbFault && String(sql).includes(dbFault.table)
          ? Promise.reject(dbFault.error)
          : db[method](sql, params)
      );
      return fn({ ...db, get: guard('get'), all: guard('all'), run: guard('run') });
    });

    originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      const callIndex = upstreamCalls;
      upstreamCalls += 1;
      return nextUpstream(callIndex);
    };
  });

  beforeEach(() => {
    upstreamCalls = 0;
    nextUpstream = () => upstreamHttpError(400);
    dbFault = null;
    process.env.OPENAI_API_KEY = configuredKey;
    process.env.AI_PROMPT_MAX_CHARS = '8000';
    app.aiGuard.config.sseIdleTimeoutMs = defaultIdleTimeoutMs;
    resetUpstreamCircuitForTests();
    errorSpy = mock.method(console, 'error', () => {});
  });

  afterEach(() => {
    mock.restoreAll();
  });

  after(async () => {
    resetUpstreamCircuitForTests();
    globalThis.fetch = originalFetch;
    restoreTestEnv(savedEnv);
    if (serverPool) await serverPool.closeAll();
    removeTestFiles();
  });

  it('AC-AUTH-10: 登录时服务内部出错只返回通用提示', async () => {
    dbFault = { table: 'FROM users', error: markedError() };
    const response = await invokeRoute(app, '/api/auth/login', LOGIN_BODY, { omitAuth: true });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(getJson(response), { code: 500, message: 'Internal Server Error' });
    assertNoLeak(response);
  });

  it('AC-AUTH-11: 请求内容不合规时仍说明具体原因', async () => {
    const response = await invokeRoute(app, '/api/auth/login', {
      ...LOGIN_BODY,
      padding: 'x'.repeat(200 * 1024),
    }, { omitAuth: true });
    assert.equal(response.statusCode, 413);
    assert.deepEqual(getJson(response), { code: 413, message: 'request entity too large' });
  });

  it('AC-ANSWER-13: 生成解析时服务出错只返回通用提示', async () => {
    const scenarios = [
      { name: '上游返回错误', calls: 1, setup: () => { nextUpstream = () => upstreamHttpError(400); } },
      {
        name: '上游抛出异常',
        calls: 0,
        setup: () => { mock.method(ChatOpenAI.prototype, 'invoke', async () => { throw markedError(); }); },
      },
      {
        name: '补生成时出错',
        calls: 2,
        setup: () => {
          nextUpstream = (index) => (index === 0 ? upstreamCompletion('<p>bad</p>') : upstreamHttpError(400));
        },
      },
      { name: '内部读库出错', calls: 0, setup: () => { dbFault = { table: 'problem_details', error: markedError() }; } },
    ];
    for (const { name, calls, setup } of scenarios) {
      ChatOpenAI.prototype.invoke.mock?.restore();
      upstreamCalls = 0;
      errorSpy.mock.resetCalls();
      setup();
      const { response, audit } = await callAndAudit(GENERATE_ROUTE, { force: true });
      assert.equal(response.statusCode, 500, name);
      assert.deepEqual(getJson(response), { code: 500, message: UNAVAILABLE }, name);
      assertNoLeak(response);
      assert.equal(audit.reason, 'server_error', name);
      assert.equal(upstreamCalls, calls, name);
      assertLogged();
    }
  });

  it('AC-ANSWER-14: 生成解析因已知原因失败时仍说明具体原因', async () => {
    const missing = await callAndAudit('/api/problems/9999/answer/generate', { force: true });
    assert.equal(missing.response.statusCode, 404);
    assert.deepEqual(getJson(missing.response), { code: 404, message: 'Problem not found' });

    delete process.env.OPENAI_API_KEY;
    const noKey = await callAndAudit(GENERATE_ROUTE, { force: true });
    assert.equal(noKey.response.statusCode, 400);
    assert.deepEqual(getJson(noKey.response), { code: 400, message: 'OPENAI_API_KEY is required' });
    assert.equal(noKey.audit.reason, 'missing_api_key');
    process.env.OPENAI_API_KEY = configuredKey;

    process.env.AI_PROMPT_MAX_CHARS = '10';
    const budget = await callAndAudit(GENERATE_ROUTE, { force: true });
    assert.equal(budget.response.statusCode, 500);
    assert.deepEqual(getJson(budget.response), { code: 500, message: BUDGET_MESSAGE });
    process.env.AI_PROMPT_MAX_CHARS = '8000';

    openCircuit();
    const circuit = await callAndAudit(GENERATE_ROUTE, { force: true });
    assert.equal(circuit.response.statusCode, 503);
    assert.deepEqual(getJson(circuit.response), {
      code: 503,
      message: 'Upstream circuit is open',
      reason: 'circuit_open',
    });
  });

  it('AC-CHAT-11: 回复生成出错时只看到通用提示', async () => {
    const body = { message: '请简述缓存一致性设计' };
    const scenarios = [
      { name: '上游返回错误状态', reason: 'upstream_http', setup: () => { nextUpstream = () => upstreamHttpError(400); } },
      {
        name: '回复开始前上游抛错',
        reason: 'server_error',
        setup: () => { mock.method(ChatOpenAI.prototype, 'stream', async () => { throw markedError(); }); },
      },
      { name: '生成到一半出错', reason: 'server_error', midStream: true, setup: () => { nextUpstream = () => upstreamStream('fail'); } },
      {
        name: '内部读库出错',
        reason: 'server_error',
        setup: () => { dbFault = { table: 'FROM categories', error: markedError() }; },
      },
    ];
    for (const { name, reason, midStream, setup } of scenarios) {
      ChatOpenAI.prototype.stream.mock?.restore();
      errorSpy.mock.resetCalls();
      setup();
      const { response, audit } = await callAndAudit(CHAT_ROUTE, body);
      assert.deepEqual(getSseError(response), { type: 'error', message: UNAVAILABLE }, name);
      assertNoLeak(response);
      assert.equal(audit.reason, reason, name);
      assert.equal(getSseEvents(response).some((event) => event.type === 'delta'), Boolean(midStream), name);
      assertLogged();
    }
  });

  it('AC-CHAT-12: 回复长时间没有新内容时提示超时', async () => {
    app.aiGuard.config.sseIdleTimeoutMs = 100;
    nextUpstream = () => upstreamStream('hang');
    const { response, audit } = await callAndAudit(CHAT_ROUTE, { message: '请简述缓存一致性设计' });
    assert.deepEqual(getSseError(response), { type: 'error', message: 'Stream idle timeout' });
    assert.equal(audit.reason, 'sse_idle_timeout');
  });

  it('AC-CHAT-13: 提问因已知原因失败时仍说明具体原因', async () => {
    const body = { message: '请简述缓存一致性设计' };

    delete process.env.OPENAI_API_KEY;
    const noKey = await callAndAudit(CHAT_ROUTE, body);
    assert.deepEqual(getSseError(noKey.response), { type: 'error', message: 'OPENAI_API_KEY is required' });
    assert.equal(noKey.audit.reason, 'missing_api_key');
    process.env.OPENAI_API_KEY = configuredKey;

    process.env.AI_PROMPT_MAX_CHARS = '10';
    const budget = await callAndAudit(CHAT_ROUTE, body);
    assert.deepEqual(getSseError(budget.response), { type: 'error', message: BUDGET_MESSAGE });
    process.env.AI_PROMPT_MAX_CHARS = '8000';

    openCircuit();
    const circuit = await callAndAudit(CHAT_ROUTE, body);
    assert.deepEqual(getSseError(circuit.response), {
      type: 'error',
      message: 'Upstream circuit is open',
      reason: 'circuit_open',
    });
    resetUpstreamCircuitForTests();

    const empty = await callAndAudit(CHAT_ROUTE, { message: '' });
    assert.deepEqual(getSseError(empty.response), { type: 'error', message: 'Empty message' });
    assert.equal(empty.audit.reason, 'empty_message');

    const limit = app.aiGuard.config.maxInputChars;
    const tooLong = await callAndAudit(CHAT_ROUTE, { message: 'x'.repeat(limit + 1) });
    assert.equal(tooLong.response.statusCode, 400);
    assert.deepEqual(getJson(tooLong.response), { code: 400, message: `message is too long (>${limit})` });
  });

  it('chat、generate 与兜底 500 的异常原文连同 requestId 写入 console.error', async () => {
    await callAndAudit(CHAT_ROUTE, { message: '请简述缓存一致性设计' });
    assertLogged();

    errorSpy.mock.resetCalls();
    nextUpstream = () => upstreamStream('fail');
    await callAndAudit(CHAT_ROUTE, { message: '请简述缓存一致性设计' });
    assertLogged();

    errorSpy.mock.resetCalls();
    nextUpstream = () => upstreamHttpError(400);
    await callAndAudit(GENERATE_ROUTE, { force: true });
    assertLogged();

    errorSpy.mock.resetCalls();
    dbFault = { table: 'FROM users', error: markedError() };
    await invokeRoute(app, '/api/auth/login', LOGIN_BODY, { omitAuth: true });
    assertLogged();
  });

  it('chat 上游 HTTP 错误的审计 upstreamStatus 保持不变', async () => {
    nextUpstream = () => upstreamHttpError(429);
    const { response, audit } = await callAndAudit(CHAT_ROUTE, { message: '请简述缓存一致性设计' });
    assert.deepEqual(getSseError(response), { type: 'error', message: UNAVAILABLE });
    assert.equal(audit.reason, 'upstream_http');
    assert.equal(audit.upstreamStatus, 429);
  });

  it('AC-ERR-01: 兜底中间件按状态码区分：≥500 隐藏原文，<500 保持原文', async () => {
    const cases = [
      { error: markedError({ status: 503 }), status: 503, message: 'Internal Server Error' },
      { error: markedError({ statusCode: 502 }), status: 502, message: 'Internal Server Error' },
      { error: markedError({ status: 409 }), status: 409, message: `internal detail ${MARKER}` },
      { error: Object.assign(new Error(''), { status: 422 }), status: 422, message: 'Internal Server Error' },
    ];
    for (const { error, status, message } of cases) {
      dbFault = { table: 'FROM users', error };
      const response = await invokeRoute(app, '/api/auth/login', LOGIN_BODY, { omitAuth: true });
      assert.equal(response.statusCode, status);
      assert.deepEqual(getJson(response), { code: status, message });
    }
  });
});
