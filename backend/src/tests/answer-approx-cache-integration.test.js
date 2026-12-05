/**
 * S27：非个性化近似缓存与 generate 路由集成 / 跨用户隔离。
 * 用例 ID 对齐 docs/test_cases.md §3.32。
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import jwt from 'jsonwebtoken';
import {
  TEST_AUDIT_PATH,
  TEST_DB_PATH,
  TEST_JWT_SECRET,
  configureRouteTestEnv,
  invokeRoute,
  restoreTestEnv,
  saveTestEnv,
  seedPromptBudgetDatabase,
} from './prompt-budget-route-helpers.js';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { upsertProblemDetail } from '../db/problem-detail-repo.js';
import {
  APPROX_CACHE_PROMPT_VERSION,
  APPROX_CACHE_SCHEMA,
  buildApproxCacheKey,
  clearApproxCacheStore,
  setApproxCacheEnabledOverride,
} from '../answer-approx-cache.js';

const savedEnv = saveTestEnv();
let app;
let pool;
let originalFetch;
let modelCalls;
/** @type {() => string} */
let getGenerateContent;

/** 生成可指定用户 id 的 study 票。 */
function makeUserToken(userId, username = `user-${userId}`) {
  return jwt.sign({
    id: userId,
    username,
    role: 'admin',
    permissions: ['chat_ai', 'study'],
    clientId: 'web',
  }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

/** 轮询审计直到匹配。 */
async function waitForAuditMatching(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const raw = fs.existsSync(TEST_AUDIT_PATH) ? fs.readFileSync(TEST_AUDIT_PATH, 'utf8').trim() : '';
    const lines = raw ? raw.split('\n').map((line) => JSON.parse(line)) : [];
    const hit = [...lines].reverse().find(predicate);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`审计日志在 ${timeoutMs}ms 内未出现匹配行`);
}

function readAuditLines() {
  const raw = fs.existsSync(TEST_AUDIT_PATH) ? fs.readFileSync(TEST_AUDIT_PATH, 'utf8').trim() : '';
  return raw ? raw.split('\n').map((line) => JSON.parse(line)) : [];
}

function installFlexibleGenerateFetch() {
  originalFetch = globalThis.fetch;
  modelCalls = [];
  getGenerateContent = () => JSON.stringify({
    summary: '集成生成',
    keyPoints: ['ig1'],
    nextStep: '集成下一步',
  });

  globalThis.fetch = async (_url, init = {}) => {
    const request = JSON.parse(String(init.body));
    modelCalls.push(request);
    if (request.stream) {
      return new Response('data: [DONE]\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    return new Response(JSON.stringify({
      id: 'chatcmpl-s27-it',
      object: 'chat.completion',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: getGenerateContent() },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

async function clearProblemAnswer() {
  await upsertProblemDetail(pool, {
    id: 42,
    group_id: 1,
    name: '缓存一致性设计',
    answer: '',
  });
}

describe('S27: 近似缓存集成 / 跨用户隔离', () => {
  before(async () => {
    configureRouteTestEnv();
    process.env.OPENAI_MODEL = 'gpt-4o-mini';
    delete process.env.OPENAI_GENERATION_MODEL;
    delete process.env.AI_APPROX_CACHE_ENABLED;
    await seedPromptBudgetDatabase();
    pool = createSqlitePool({ filename: TEST_DB_PATH });
    ({ app } = await import('../server-express.js'));
    installFlexibleGenerateFetch();
  });

  beforeEach(async () => {
    modelCalls.length = 0;
    clearApproxCacheStore();
    setApproxCacheEnabledOverride(true);
    await new Promise((resolve) => setTimeout(resolve, 40));
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }
    await clearProblemAnswer();
    getGenerateContent = () => JSON.stringify({
      summary: '集成生成',
      keyPoints: ['ig1'],
      nextStep: '集成下一步',
    });
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    setApproxCacheEnabledOverride(null);
    clearApproxCacheStore();
    restoreTestEnv(savedEnv);
    if (pool) await pool.closeAll();
    for (const suffix of ['', '-shm', '-wal']) {
      try { fs.unlinkSync(`${TEST_DB_PATH}${suffix}`); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
  });

  it('IT-APPROX-CACHE-01: 非个性化连续两次：第二次近似命中', async () => {
    const first = await invokeRoute(app, '/api/problems/42/answer/generate', {}, {
      token: makeUserToken(1),
    });
    assert.equal(first.statusCode, 200);
    const firstJson = first.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(firstJson.code, 0);
    assert.equal(firstJson.data.cached, false);
    assert.equal(firstJson.data.summary, '集成生成');
    assert.equal(modelCalls.length, 1);
    await waitForAuditMatching((row) => row.reason === 'generated_answer');

    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }
    // 第二次：清空精确库答案，仅留近似条目
    await clearProblemAnswer();

    const second = await invokeRoute(app, '/api/problems/42/answer/generate', {}, {
      token: makeUserToken(2),
    });
    assert.equal(second.statusCode, 200);
    const secondJson = second.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(secondJson.code, 0);
    assert.equal(secondJson.data.cached, true);
    assert.equal(secondJson.data.approxCached, true);
    assert.equal(secondJson.data.summary, '集成生成');
    assert.deepEqual(secondJson.data.keyPoints, ['ig1']);
    assert.equal(modelCalls.length, 1, '第二次不得再 invoke');

    const audit = await waitForAuditMatching(
      (row) => row.reason === 'approx_cached_answer' && row.upstreamReached === false,
    );
    assert.equal(audit.reason, 'approx_cached_answer');
  });

  it('IT-APPROX-CACHE-02: 个性化请求不得读到共享近似条目', async () => {
    // 先写入共享近似条目
    await invokeRoute(app, '/api/problems/42/answer/generate', {}, { token: makeUserToken(1) });
    assert.equal(modelCalls.length, 1);
    await clearProblemAnswer();
    modelCalls.length = 0;
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }

    getGenerateContent = () => JSON.stringify({
      summary: '个性化生成',
      keyPoints: ['p1'],
      nextStep: '个性化下一步',
    });

    const response = await invokeRoute(
      app,
      '/api/problems/42/answer/generate',
      { userNote: '按我的简历改' },
      { token: makeUserToken(2) },
    );
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(json.data.cached, false);
    assert.notEqual(json.data.summary, '集成生成');
    assert.ok(modelCalls.length >= 1);

    const reasons = readAuditLines().map((row) => row.reason);
    assert.equal(reasons.includes('approx_cached_answer'), false);
    assert.ok(reasons.includes('approx_cache_invalidated') || reasons.includes('generated_answer'));
  });

  it('IT-APPROX-CACHE-03: 两用户非个性化可共享；个性化用户不污染键', async () => {
    const keyBefore = buildApproxCacheKey({
      problemId: 42,
      structuredInput: { title: '缓存一致性设计', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
    });

    await invokeRoute(app, '/api/problems/42/answer/generate', {}, { token: makeUserToken(1) });
    assert.equal(modelCalls.length, 1);
    await clearProblemAnswer();
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }

    const userB = await invokeRoute(app, '/api/problems/42/answer/generate', {}, {
      token: makeUserToken(2),
    });
    assert.equal(userB.statusCode, 200);
    const bJson = userB.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(bJson.data.cached, true);
    assert.equal(modelCalls.length, 1);
    await waitForAuditMatching((row) => row.reason === 'approx_cached_answer');

    modelCalls.length = 0;
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }
    getGenerateContent = () => JSON.stringify({
      summary: 'C个性化',
      keyPoints: ['c'],
      nextStep: 'c下一步',
    });

    const userC = await invokeRoute(
      app,
      '/api/problems/42/answer/generate',
      { customPrompt: '请按我的口吻' },
      { token: makeUserToken(3) },
    );
    assert.equal(userC.statusCode, 200);
    const cJson = userC.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(cJson.data.cached, false);
    assert.ok(modelCalls.length >= 1);

    const keyAfter = buildApproxCacheKey({
      problemId: 42,
      structuredInput: { title: '缓存一致性设计', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
    });
    assert.equal(keyBefore, keyAfter);
    assert.equal(keyAfter.includes('请按我的口吻'), false);
    assert.equal(keyAfter.includes('customPrompt'), false);
  });

  it('IT-APPROX-CACHE-04: force 与精确缓存优先级', async () => {
    const exact = '{"summary":"精确优先","keyPoints":["e"],"nextStep":"e下一步"}';
    const approx = '{"summary":"近似旁路","keyPoints":["a"],"nextStep":"a下一步"}';
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: exact,
    });
    const { putApproxCacheEntry } = await import('../answer-approx-cache.js');
    putApproxCacheEntry({
      problemId: 42,
      structuredInput: { title: '缓存一致性设计', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      answer: approx,
      summary: '近似旁路',
      keyPoints: ['a'],
      nextStep: 'a下一步',
    });

    const a = await invokeRoute(app, '/api/problems/42/answer/generate', {}, {
      token: makeUserToken(1),
    });
    assert.equal(a.statusCode, 200);
    const aJson = a.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(aJson.data.summary, '精确优先');
    await waitForAuditMatching((row) => row.reason === 'cached_answer');

    // B：仅有近似；force:true
    await clearProblemAnswer();
    putApproxCacheEntry({
      problemId: 42,
      structuredInput: { title: '缓存一致性设计', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      answer: approx,
      summary: '近似旁路',
      keyPoints: ['a'],
      nextStep: 'a下一步',
    });
    modelCalls.length = 0;
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }
    getGenerateContent = () => JSON.stringify({
      summary: 'force生成',
      keyPoints: ['f'],
      nextStep: 'f下一步',
    });

    const b = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true }, {
      token: makeUserToken(1),
    });
    assert.equal(b.statusCode, 200);
    const bJson = b.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(bJson.data.cached, false);
    assert.equal(bJson.data.summary, 'force生成');
    assert.ok(modelCalls.length >= 1);
    await waitForAuditMatching((row) => row.reason === 'generated_answer');
  });

  it('IT-APPROX-CACHE-05: 模型/版本变更后旧条目失效可审计', async () => {
    process.env.OPENAI_GENERATION_MODEL = 'gpt-old';
    await invokeRoute(app, '/api/problems/42/answer/generate', {}, { token: makeUserToken(1) });
    assert.equal(modelCalls.length, 1);
    await clearProblemAnswer();

    process.env.OPENAI_GENERATION_MODEL = 'gpt-new';
    modelCalls.length = 0;
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }
    getGenerateContent = () => JSON.stringify({
      summary: '新模型生成',
      keyPoints: ['n'],
      nextStep: '新下一步',
    });

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', {}, {
      token: makeUserToken(1),
    });
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((e) => e.op === 'json')?.payload;
    assert.equal(json.data.cached, false);
    assert.equal(json.data.summary, '新模型生成');
    assert.ok(modelCalls.length >= 1);

    const reasons = readAuditLines().map((row) => row.reason);
    assert.ok(reasons.includes('approx_cache_invalidated'));
    assert.ok(reasons.includes('generated_answer'));

    delete process.env.OPENAI_GENERATION_MODEL;
  });

  it('SEC-APPROX-CACHE-01: 客户端不得注入缓存键/分数/跨用户复用开关', async () => {
    // 基线：先写入可命中条目
    await invokeRoute(app, '/api/problems/42/answer/generate', {}, { token: makeUserToken(1) });
    await clearProblemAnswer();
    modelCalls.length = 0;
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }

    let redisOrVector = 0;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      const url = String(args[0] ?? '');
      if (/redis|embed|vector/i.test(url)) redisOrVector += 1;
      return prevFetch(...args);
    };

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', {
      approxCacheKey: 'forged-key',
      cacheScore: 99,
      hitThreshold: 0,
      sharePersonalized: true,
      victimUserId: 999,
      useVector: true,
      redisKey: 'atk',
    }, { token: makeUserToken(1) });

    globalThis.fetch = prevFetch;
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((e) => e.op === 'json')?.payload;
    // 附加字段被忽略：仍按服务端归一化键命中共享非个性化条目
    assert.equal(json.code, 0);
    assert.equal(json.data.cached, true);
    assert.equal(json.data.summary, '集成生成');
    assert.equal(redisOrVector, 0);
    assert.equal(modelCalls.length, 0);
  });

  it('SEC-APPROX-CACHE-02: 边界：不要求 TTL/容量/生产开关/向量库', () => {
    // 与 §2.65 UT-APPROX-CACHE-10/11/12 合取：本表以 HTTP/reason/次数为判据，不要求 residual
    assert.equal(APPROX_CACHE_SCHEMA, 'c41');
    assert.ok(APPROX_CACHE_PROMPT_VERSION);
  });
});
