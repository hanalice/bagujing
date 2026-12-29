/**
 * S337：generate 结构化解析再试路径计入两次上游用量；第二次熔断/异常按第一次结算。
 * 验收 ID 对齐 docs/test_cases.md 第 3 章 AC-ANSWER-09～AC-ANSWER-12。
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TEST_AUDIT_PATH,
  TEST_DB_PATH,
  configureRouteTestEnv,
  invokeRoute,
  readAuditLines,
  restoreTestEnv,
  saveTestEnv,
  seedPromptBudgetDatabase,
} from './prompt-budget-route-helpers.js';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { getProblemDetailById, upsertProblemDetail } from '../db/problem-detail-repo.js';
import { serializeStructuredAnswer } from '../answer-structured-json.js';
import {
  resetUpstreamRetryForTests,
  setUpstreamRetryForTests,
} from '../upstream-retry.js';
import {
  getUpstreamCircuit,
  resetUpstreamCircuitForTests,
} from '../upstream-circuit.js';

const savedEnv = saveTestEnv();
let app;
let pool;
let originalFetch;
let originalCircuitRun;
/** @type {Array<{ stream?: boolean, httpStatus: number }>} */
let modelCalls;
/**
 * @type {(callIndex: number) => {
 *   status?: number,
 *   content?: string,
 *   usage?: { prompt_tokens: number, completion_tokens: number, total_tokens?: number } | null,
 * }}
 */
let nextGenerate;

const OK_JSON = JSON.stringify({
  summary: 'ok',
  keyPoints: ['k'],
  nextStep: 'n',
});

const BAD_HTML = '<p>bad</p>';

/** 与 ai-guard 内部 estimateTokensByText 一致：ceil(len/4)，至少 1 */
function estimateTokensByText(text) {
  return Math.max(1, Math.ceil(String(text ?? '').length / 4));
}

function metricsTokens() {
  const text = app.aiGuard.getMetrics();
  const match = String(text).match(/ai_guard_tokens_total (\d+)/);
  return match ? Number(match[1]) : 0;
}

// 安装可按调用序号返回不同 content / usage / HTTP 状态的 OpenAI 兼容 fetch stub。
function installParseRetryUsageFetch() {
  originalFetch = globalThis.fetch;
  modelCalls = [];
  nextGenerate = () => ({
    status: 200,
    content: OK_JSON,
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
  });

  globalThis.fetch = async (_url, init = {}) => {
    const request = JSON.parse(String(init.body));
    if (request.stream) {
      throw new Error('S337 stub 不覆盖 chat stream');
    }

    const callIndex = modelCalls.filter((c) => c.stream === false).length;
    const step = nextGenerate(callIndex) || {};
    const status = step.status ?? 200;
    modelCalls.push({ stream: false, httpStatus: status });
    if (status !== 200) {
      return new Response(JSON.stringify({ error: { message: `generate ${status}` } }), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }
    const payload = {
      id: 'chatcmpl-s337',
      object: 'chat.completion',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: step.content ?? OK_JSON },
        finish_reason: 'stop',
      }],
    };
    if (step.usage) payload.usage = step.usage;
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

function countGenerateInvokes() {
  return modelCalls.filter((c) => c.stream === false).length;
}

function getJson(response) {
  return response.callOrder.find((entry) => entry.op === 'json')?.payload;
}

/** 第一次上游成功返回后打开熔断，使同请求第二次 invoke 直接 circuit_open。 */
function armCircuitOpenAfterFirstGenerateRound() {
  const circuit = getUpstreamCircuit();
  originalCircuitRun = circuit.run.bind(circuit);
  let rounds = 0;
  circuit.run = async (fn) => {
    const result = await originalCircuitRun(fn);
    rounds += 1;
    if (rounds === 1) {
      circuit.configure({
        failureThreshold: 1,
        consecutiveFailures: 1,
        openDurationMs: 60_000,
      });
    }
    return result;
  };
}

function restoreCircuitRun() {
  if (originalCircuitRun) {
    getUpstreamCircuit().run = originalCircuitRun;
    originalCircuitRun = undefined;
  }
}

describe('S337: generate 解析再试计入两次上游用量', () => {
  before(async () => {
    configureRouteTestEnv();
    await seedPromptBudgetDatabase();
    pool = createSqlitePool({ filename: TEST_DB_PATH });
    ({ app } = await import('../server-express.js'));
    installParseRetryUsageFetch();
  });

  beforeEach(async () => {
    modelCalls.length = 0;
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    resetUpstreamRetryForTests();
    setUpstreamRetryForTests({ jitterMs: [0, 0], sleep: async () => {} });
    restoreCircuitRun();
    resetUpstreamCircuitForTests();
    nextGenerate = () => ({
      status: 200,
      content: OK_JSON,
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    });
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: null,
    });
  });

  after(async () => {
    restoreCircuitRun();
    resetUpstreamRetryForTests();
    resetUpstreamCircuitForTests();
    globalThis.fetch = originalFetch;
    restoreTestEnv(savedEnv);
    if (pool) await pool.closeAll();
    for (const suffix of ['', '-shm', '-wal']) {
      try { fs.unlinkSync(`${TEST_DB_PATH}${suffix}`); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
  });

  it('AC-ANSWER-09: 解析补生成后额度按整次请求扣减', async () => {
    nextGenerate = (i) => (i === 0
      ? {
        content: BAD_HTML,
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }
      : {
        content: OK_JSON,
        usage: { prompt_tokens: 100, completion_tokens: 60, total_tokens: 160 },
      });

    const tokensBefore = metricsTokens();
    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 200);
    const json = getJson(response);
    assert.equal(json.code, 0);
    assert.equal(json.data.summary, 'ok');
    assert.deepEqual(json.data.keyPoints, ['k']);
    assert.equal(json.data.nextStep, 'n');
    assert.equal(countGenerateInvokes(), 2);

    const row = await getProblemDetailById(pool, 42);
    const stored = JSON.parse(row.answer);
    assert.equal(stored.summary, 'ok');

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'generated_answer');
    assert.equal(audit.totalTokens, 310);
    assert.equal(audit.promptTokens, 200);
    assert.equal(audit.completionTokens, 110);
    assert.equal(audit.token_source, 'upstream');
    assert.equal(metricsTokens() - tokensBefore, 310);
  });

  it('AC-ANSWER-10: 补生成仍不合格时额度仍扣减', async () => {
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: 'PRE-S337-OLD',
    });
    nextGenerate = (i) => (i === 0
      ? {
        content: BAD_HTML,
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }
      : {
        content: BAD_HTML,
        usage: { prompt_tokens: 100, completion_tokens: 60, total_tokens: 160 },
      });

    const tokensBefore = metricsTokens();
    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 502);
    assert.equal(getJson(response).code, 502);
    assert.equal(countGenerateInvokes(), 2);

    const row = await getProblemDetailById(pool, 42);
    assert.equal(row.answer, 'PRE-S337-OLD');

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'invalid_structured_answer');
    assert.equal(audit.totalTokens, 310);
    assert.equal(audit.token_source, 'upstream');
    assert.equal(metricsTokens() - tokensBefore, 310);
  });

  it('AC-ANSWER-11: 补生成遇上熔断时已消耗仍计入额度', async () => {
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: 'PRE-S337-CIRCUIT',
    });
    nextGenerate = () => ({
      content: BAD_HTML,
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    });
    armCircuitOpenAfterFirstGenerateRound();

    const tokensBefore = metricsTokens();
    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 503);
    const json = getJson(response);
    assert.equal(json.reason, 'circuit_open');
    assert.equal(countGenerateInvokes(), 1);

    const row = await getProblemDetailById(pool, 42);
    assert.equal(row.answer, 'PRE-S337-CIRCUIT');

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'circuit_open');
    assert.equal(audit.upstreamReached, true);
    assert.ok(audit.totalTokens > 0);
    assert.equal(audit.totalTokens, 150);
    assert.equal(metricsTokens() - tokensBefore, 150);
  });

  it('AC-ANSWER-12: 补生成时服务出错已消耗仍计入额度', async () => {
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: 'PRE-S337-ERR',
    });
    nextGenerate = (i) => (i === 0
      ? {
        content: BAD_HTML,
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }
      : { status: 400 });

    const tokensBefore = metricsTokens();
    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 500);
    assert.equal(countGenerateInvokes(), 2);

    const row = await getProblemDetailById(pool, 42);
    assert.equal(row.answer, 'PRE-S337-ERR');

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'server_error');
    assert.equal(audit.upstreamReached, true);
    assert.ok(audit.totalTokens > 0);
    assert.equal(audit.totalTokens, 150);
    assert.equal(metricsTokens() - tokensBefore, 150);
  });

  it('未走再试的单次成功路径审计数字不变', async () => {
    nextGenerate = () => ({
      content: OK_JSON,
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 200);
    assert.equal(countGenerateInvokes(), 1);

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'generated_answer');
    assert.equal(audit.promptTokens, 100);
    assert.equal(audit.completionTokens, 20);
    assert.equal(audit.totalTokens, 120);
    assert.equal(audit.token_source, 'upstream');
  });

  it('再试路径任一次缺 usage 时按两次估算结算', async () => {
    nextGenerate = (i) => (i === 0
      ? { content: BAD_HTML, usage: null }
      : { content: OK_JSON, usage: null });

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 200);
    assert.equal(countGenerateInvokes(), 2);

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'generated_answer');
    assert.equal(audit.token_source, 'estimate');
    const bothBodies = `${BAD_HTML}${OK_JSON}`;
    assert.equal(audit.completionTokens, estimateTokensByText(bothBodies));
    assert.ok(audit.promptTokens > 0);
    // 对照：同夹具单次成功无 usage 时 prompt 只计一次
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: null,
    });
    nextGenerate = () => ({ content: OK_JSON, usage: null });
    const single = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(single.statusCode, 200);
    const [singleAudit] = await readAuditLines(1);
    assert.equal(singleAudit.token_source, 'estimate');
    const serialized = serializeStructuredAnswer({
      summary: 'ok',
      keyPoints: ['k'],
      nextStep: 'n',
    });
    assert.equal(singleAudit.completionTokens, estimateTokensByText(serialized));
    assert.equal(audit.promptTokens, singleAudit.promptTokens * 2);
  });
});
