/**
 * S27：解析近似缓存单元（纯函数 + generate handler 探针）。
 * 用例 ID 对齐 docs/test_cases.md §2.65。
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TEST_AUDIT_PATH,
  TEST_DB_PATH,
  configureRouteTestEnv,
  invokeRoute,
  restoreTestEnv,
  saveTestEnv,
  seedPromptBudgetDatabase,
} from './prompt-budget-route-helpers.js';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { upsertProblemDetail } from '../db/problem-detail-repo.js';
import {
  APPROX_CACHE_HIT_THRESHOLD,
  APPROX_CACHE_PROMPT_VERSION,
  APPROX_CACHE_SCHEMA,
  buildApproxCacheKey,
  clearApproxCacheStore,
  getApproxCacheInvalidationEvents,
  getApproxCacheReadCount,
  getApproxCacheSize,
  hasPersonalizedGenerateInput,
  isApproxCacheEnabled,
  lookupApproxCache,
  noteApproxCacheInvalidation,
  putApproxCacheEntry,
  scoreApproxStructuredInput,
  setApproxCacheEnabledOverride,
  setApproxCacheInvalidationProbe,
} from '../answer-approx-cache.js';

const savedEnv = saveTestEnv();
const BACKEND_SRC = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const APPROX_MODULE_PATH = path.join(BACKEND_SRC, 'answer-approx-cache.js');

let app;
let pool;
let originalFetch;
let modelCalls;
/** @type {() => string} */
let getGenerateContent;

/** 轮询审计 NDJSON 直到出现匹配行。 */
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

/** 读取全部审计行。 */
function readAuditLines() {
  const raw = fs.existsSync(TEST_AUDIT_PATH) ? fs.readFileSync(TEST_AUDIT_PATH, 'utf8').trim() : '';
  return raw ? raw.split('\n').map((line) => JSON.parse(line)) : [];
}

/** 安装可切换 content 的 OpenAI 兼容 fetch stub。 */
function installFlexibleGenerateFetch() {
  originalFetch = globalThis.fetch;
  modelCalls = [];
  getGenerateContent = () => JSON.stringify({
    summary: '生成结论',
    keyPoints: ['g1'],
    nextStep: '生成下一步',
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
      id: 'chatcmpl-s27',
      object: 'chat.completion',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: getGenerateContent() },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 1, completion_tokens: 3, total_tokens: 4 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

/** 预置题面为空答案，并写入一条可命中的近似条目。 */
async function seedEmptyDetailWithApprox({
  title = '缓存一致性设计',
  answerJson = '{"summary":"近似结论","keyPoints":["a1","a2"],"nextStep":"近似下一步"}',
  modelId = 'gpt-4o-mini',
  promptVersion = APPROX_CACHE_PROMPT_VERSION,
} = {}) {
  await upsertProblemDetail(pool, {
    id: 42,
    group_id: 1,
    name: title,
    answer: '',
  });
  const parsed = JSON.parse(answerJson);
  putApproxCacheEntry({
    problemId: 42,
    structuredInput: { title, schema: APPROX_CACHE_SCHEMA },
    modelId,
    promptVersion,
    answer: answerJson,
    summary: parsed.summary,
    keyPoints: parsed.keyPoints,
    nextStep: parsed.nextStep,
  });
}

describe('S27: 解析近似缓存（单元）', () => {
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
    setApproxCacheInvalidationProbe(null);
    await new Promise((resolve) => setTimeout(resolve, 40));
    try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }
    getGenerateContent = () => JSON.stringify({
      summary: '生成结论',
      keyPoints: ['g1'],
      nextStep: '生成下一步',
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

  it('UT-APPROX-CACHE-01: 非个性化 + 归一化键全等 → 近似命中且零次上游', async () => {
    // 响应锁定 cached===true（兼 approxCached===true）
    const answerJson = '{"summary":"近似结论","keyPoints":["a1","a2"],"nextStep":"近似下一步"}';
    await seedEmptyDetailWithApprox({ answerJson });

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', {});
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((entry) => entry.op === 'json')?.payload;
    assert.equal(json.code, 0);
    assert.equal(json.data.cached, true);
    assert.equal(json.data.approxCached, true);
    assert.equal(json.data.summary, '近似结论');
    assert.deepEqual(json.data.keyPoints, ['a1', 'a2']);
    assert.equal(json.data.nextStep, '近似下一步');
    assert.equal(modelCalls.length, 0);

    const audit = await waitForAuditMatching(
      (row) => row.reason === 'approx_cached_answer' && row.upstreamReached === false,
    );
    assert.equal(audit.reason, 'approx_cached_answer');
    assert.equal(audit.upstreamReached, false);
  });

  it('UT-APPROX-CACHE-02: 命中门槛：空白/键序差异经归一化后仍命中', async () => {
    const structuredStore = { title: 'LRU 缓存', schema: 'c41' };
    const structuredReq = { schema: 'c41', title: '  LRU  缓存  ' };
    const keyA = buildApproxCacheKey({
      problemId: 42,
      structuredInput: structuredStore,
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
    });
    const keyB = buildApproxCacheKey({
      problemId: 42,
      structuredInput: structuredReq,
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
    });
    assert.equal(keyA, keyB);
    assert.notEqual(
      JSON.stringify(structuredStore),
      JSON.stringify(structuredReq),
      '原始 JSON 字节不应全等，证明门槛建立在归一化',
    );

    const answerJson = '{"summary":"LRU近似","keyPoints":["k"],"nextStep":"n"}';
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: 'LRU 缓存',
      answer: '',
    });
    putApproxCacheEntry({
      problemId: 42,
      structuredInput: structuredStore,
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      answer: answerJson,
      summary: 'LRU近似',
      keyPoints: ['k'],
      nextStep: 'n',
    });

    // 题面 name 与存条目 title 一致（handler 用 detail.name 建键）；键序/空白由纯函数已证明
    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: false });
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((entry) => entry.op === 'json')?.payload;
    assert.equal(json.data.cached, true);
    assert.equal(modelCalls.length, 0);
    const audit = await waitForAuditMatching((row) => row.reason === 'approx_cached_answer');
    assert.equal(audit.reason, 'approx_cached_answer');
  });

  it('UT-APPROX-CACHE-03: 未达门槛：归一化后键不同则 miss', async () => {
    // 同 problemId 近邻：存 LRU，请求题面 LFU → below_threshold + invalidated
    const nearScore = scoreApproxStructuredInput(
      { title: 'LFU 缓存', schema: APPROX_CACHE_SCHEMA },
      { title: 'LRU 缓存', schema: APPROX_CACHE_SCHEMA },
    );
    assert.ok(nearScore > 0);
    assert.ok(nearScore < APPROX_CACHE_HIT_THRESHOLD);

    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: 'LFU 缓存',
      answer: '',
    });
    putApproxCacheEntry({
      problemId: 42,
      structuredInput: { title: 'LRU 缓存', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      answer: '{"summary":"旧LRU","keyPoints":["x"],"nextStep":"y"}',
      summary: '旧LRU',
      keyPoints: ['x'],
      nextStep: 'y',
    });

    const pure = lookupApproxCache({
      problemId: 42,
      structuredInput: { title: 'LFU 缓存', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
    });
    assert.equal(pure.hit, false);
    assert.equal(pure.invalidateReason, 'below_threshold');
    assert.ok(pure.candidate);
    assert.ok(pure.score < APPROX_CACHE_HIT_THRESHOLD);

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', {});
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((entry) => entry.op === 'json')?.payload;
    assert.equal(json.code, 0);
    assert.equal(json.data.cached, false);
    assert.notEqual(json.data.summary, '旧LRU');
    assert.ok(modelCalls.length >= 1);

    const reasons = readAuditLines().map((row) => row.reason);
    assert.ok(reasons.includes('approx_cache_invalidated'));
    assert.ok(reasons.includes('generated_answer'));
    assert.equal(reasons.includes('approx_cached_answer'), false);
  });

  it('UT-APPROX-CACHE-04: 个性化字段存在 → 禁止近似命中', async () => {
    await seedEmptyDetailWithApprox();

    const cases = [
      { userNote: '按我的简历改' },
      { customPrompt: '更口语' },
      { tone: '正式' },
      { audience: '校招' },
      { preferences: { focus: '系统设计' } },
      { personalize: true },
      { userId: 'u-9' },
    ];

    for (const body of cases) {
      assert.equal(hasPersonalizedGenerateInput(body), true, JSON.stringify(body));
      modelCalls.length = 0;
      clearApproxCacheStore();
      await seedEmptyDetailWithApprox();
      try { fs.writeFileSync(TEST_AUDIT_PATH, ''); } catch { /* ignore */ }

      const response = await invokeRoute(app, '/api/problems/42/answer/generate', body);
      assert.equal(response.statusCode, 200);
      const json = response.callOrder.find((entry) => entry.op === 'json')?.payload;
      assert.equal(json.data.cached, false);
      assert.notEqual(json.data.summary, '近似结论');
      assert.ok(modelCalls.length >= 1);

      const reasons = readAuditLines().map((row) => row.reason);
      assert.equal(reasons.includes('approx_cached_answer'), false);
      assert.ok(
        reasons.includes('approx_cache_invalidated') || reasons.includes('generated_answer'),
      );
      // 查找前已见候选 → 必须写 invalidated
      assert.ok(reasons.includes('approx_cache_invalidated'), `body=${JSON.stringify(body)}`);
    }

    assert.equal(hasPersonalizedGenerateInput({}), false);
    assert.equal(hasPersonalizedGenerateInput({ force: true }), false);
    assert.equal(hasPersonalizedGenerateInput({ userNote: '  ' }), false);
  });

  it('UT-APPROX-CACHE-05: 缓存键不含 user id / 个性化原文', () => {
    const structuredInput = { title: 'LRU 缓存', schema: 'c41' };
    const keyA = buildApproxCacheKey({
      problemId: 42,
      structuredInput,
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      // 故意传入不应进入键的字段（函数签名忽略）
      userId: 1,
      userNote: '秘密笔记',
    });
    const keyB = buildApproxCacheKey({
      problemId: 42,
      structuredInput,
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      userId: 2,
      'x-user-id': '2',
    });
    assert.equal(keyA, keyB);
    assert.equal(keyA.includes('秘密笔记'), false);
    assert.equal(keyA.includes('userNote'), false);
    assert.equal(keyA.includes('"userId"'), false);
    assert.equal(keyA.includes('x-user-id'), false);
    // 键中可含 problemId 与归一化 title/schema；证明不含用户主键字段
    assert.match(keyA, /42/);
    assert.match(keyA, /LRU 缓存/);
    assert.match(keyA, /c41/);
  });

  it('UT-APPROX-CACHE-06: force:true 失效：不近似命中', async () => {
    // 契约二选一：force 短路前跳过查找，断言零次读近似存储
    await seedEmptyDetailWithApprox();
    assert.equal(getApproxCacheReadCount(), 0);

    getGenerateContent = () => JSON.stringify({
      summary: '强制新结论',
      keyPoints: ['f1'],
      nextStep: '强制下一步',
    });

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((entry) => entry.op === 'json')?.payload;
    assert.equal(json.data.cached, false);
    assert.equal(json.data.summary, '强制新结论');
    assert.ok(modelCalls.length >= 1);
    assert.equal(getApproxCacheReadCount(), 0, 'force 短路须零次读近似存储');

    const audit = await waitForAuditMatching((row) => row.reason === 'generated_answer');
    assert.equal(audit.reason, 'generated_answer');
    assert.equal(
      readAuditLines().some((row) => row.reason === 'approx_cached_answer'),
      false,
    );
  });

  it('UT-APPROX-CACHE-07: 跨模型/跨版本条目不得命中', async () => {
    await seedEmptyDetailWithApprox({
      modelId: 'gpt-old',
      promptVersion: 'v1',
    });
    process.env.OPENAI_GENERATION_MODEL = 'gpt-new';

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', {});
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((entry) => entry.op === 'json')?.payload;
    assert.equal(json.data.cached, false);
    assert.notEqual(json.data.summary, '近似结论');
    assert.ok(modelCalls.length >= 1);

    const reasons = readAuditLines().map((row) => row.reason);
    assert.ok(reasons.includes('approx_cache_invalidated'));
    assert.ok(reasons.includes('generated_answer'));
    assert.equal(reasons.includes('approx_cached_answer'), false);

    delete process.env.OPENAI_GENERATION_MODEL;
  });

  it('UT-APPROX-CACHE-08: 精确 cached_answer 优先于近似', async () => {
    const exact = '{"summary":"精确库内","keyPoints":["e1"],"nextStep":"精确下一步"}';
    const approx = '{"summary":"近似不同","keyPoints":["a9"],"nextStep":"近似旁路"}';
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: exact,
    });
    putApproxCacheEntry({
      problemId: 42,
      structuredInput: { title: '缓存一致性设计', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      answer: approx,
      summary: '近似不同',
      keyPoints: ['a9'],
      nextStep: '近似旁路',
    });

    const response = await invokeRoute(app, '/api/problems/42/answer/generate', {});
    assert.equal(response.statusCode, 200);
    const json = response.callOrder.find((entry) => entry.op === 'json')?.payload;
    assert.equal(json.data.cached, true);
    assert.equal(json.data.summary, '精确库内');
    assert.notEqual(json.data.summary, '近似不同');
    assert.equal(modelCalls.length, 0);

    const audit = await waitForAuditMatching((row) => row.reason === 'cached_answer');
    assert.equal(audit.reason, 'cached_answer');
    assert.equal(
      readAuditLines().some((row) => row.reason === 'approx_cached_answer'),
      false,
    );
  });

  it('UT-APPROX-CACHE-09: 命中路径配额：upstreamReached false', async () => {
    await seedEmptyDetailWithApprox();
    const response = await invokeRoute(app, '/api/problems/42/answer/generate', {});
    assert.equal(response.statusCode, 200);

    const audit = await waitForAuditMatching(
      (row) => row.reason === 'approx_cached_answer' && row.upstreamReached === false,
    );
    assert.equal(audit.upstreamReached, false);
    assert.equal(audit.reason, 'approx_cached_answer');
    // 与 A7 合取：upstreamReached false 时不计长文本配额（totalTokens 记零）
    assert.equal(audit.totalTokens, 0);
    assert.equal(
      readAuditLines().filter((row) => row.reason === 'approx_cached_answer').length >= 1,
      true,
    );
  });

  it('UT-APPROX-CACHE-10: 无 Redis / 无向量依赖（静态+运行）', async () => {
    const src = fs.readFileSync(APPROX_MODULE_PATH, 'utf8');
    // 静态：禁止真实依赖导入/配置（不因注释误伤）
    assert.equal(/REDIS_URL/.test(src), false);
    assert.equal(/\b(?:import|require)\b[^;\n]*(?:ioredis|redis|@redis\/client)/i.test(src), false);
    assert.equal(/\b(?:createClient|VectorStore|embeddings?)\s*\(/.test(src), false);

    let redisCtor = 0;
    let vectorOrRedisFetch = 0;
    let hitFetchCount = 0;
    let missFetchCount = 0;
    let phase = 'hit';

    const prevRedis = globalThis.Redis;
    globalThis.Redis = function RedisCtorProbe() {
      redisCtor += 1;
      throw new Error('S27 禁止构造 Redis 客户端');
    };

    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      const url = String(args[0] ?? '');
      if (/redis|embed|vector/i.test(url)) {
        vectorOrRedisFetch += 1;
      }
      if (phase === 'hit') hitFetchCount += 1;
      else missFetchCount += 1;
      return prevFetch(...args);
    };

    await seedEmptyDetailWithApprox();
    const hit = await invokeRoute(app, '/api/problems/42/answer/generate', {});
    assert.equal(hit.statusCode, 200);
    assert.equal(hit.callOrder.find((e) => e.op === 'json')?.payload.data.cached, true);
    assert.equal(hitFetchCount, 0, '近似命中路径不得触发 fetch（含向量/上游）');

    phase = 'miss';
    clearApproxCacheStore();
    await upsertProblemDetail(pool, {
      id: 42,
      group_id: 1,
      name: '缓存一致性设计',
      answer: '',
    });
    const miss = await invokeRoute(app, '/api/problems/42/answer/generate', {});
    assert.equal(miss.statusCode, 200);
    assert.equal(miss.callOrder.find((e) => e.op === 'json')?.payload.data.cached, false);
    assert.ok(missFetchCount >= 1, 'miss 可走 stub 上游');

    globalThis.fetch = prevFetch;
    if (prevRedis === undefined) delete globalThis.Redis;
    else globalThis.Redis = prevRedis;

    assert.equal(redisCtor, 0, 'Redis 构造次数须为 0');
    assert.equal(vectorOrRedisFetch, 0, 'redis/embed/vector URL 的 fetch 次数须为 0');
  });

  it('UT-APPROX-CACHE-11: 生产默认开关不被本项改写', () => {
    setApproxCacheEnabledOverride(null);
    delete process.env.AI_APPROX_CACHE_ENABLED;
    assert.equal(isApproxCacheEnabled(), false, '未设 env 时默认关闭');

    process.env.AI_APPROX_CACHE_ENABLED = 'true';
    assert.equal(isApproxCacheEnabled(), true);
    delete process.env.AI_APPROX_CACHE_ENABLED;

    setApproxCacheEnabledOverride(true);
    assert.equal(isApproxCacheEnabled(), true, '测码可注入 enabled:true');
    setApproxCacheEnabledOverride(null);
  });

  it('UT-APPROX-CACHE-12: 本项不要求 TTL/容量/生产开关落地', async () => {
    assert.equal(APPROX_CACHE_HIT_THRESHOLD, 1);
    const src = fs.readFileSync(APPROX_MODULE_PATH, 'utf8');
    // residual：不实现 TTL 定时器 / 容量上限驱逐逻辑
    assert.equal(/\bsetInterval\b|\bmaxSize\s*=|\bmaxEntries\s*=|\bevict(Entry|Oldest)?\s*\(/.test(src), false);

    // 连续写入后 size === 条数，证明本项不做容量淘汰
    for (let i = 0; i < 5; i += 1) {
      putApproxCacheEntry({
        problemId: 100 + i,
        structuredInput: { title: `题${i}`, schema: APPROX_CACHE_SCHEMA },
        modelId: 'gpt-4o-mini',
        promptVersion: APPROX_CACHE_PROMPT_VERSION,
        answer: `{"summary":"s${i}","keyPoints":["k"],"nextStep":"n"}`,
      });
    }
    assert.equal(getApproxCacheSize(), 5);

    // below_threshold 分支可达 + 失效事件长度严格递增（禁止 length>=0 恒真）
    putApproxCacheEntry({
      problemId: 77,
      structuredInput: { title: 'LRU 缓存', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
      answer: '{"summary":"近邻","keyPoints":["k"],"nextStep":"n"}',
    });
    const before = getApproxCacheInvalidationEvents().length;
    const below = lookupApproxCache({
      problemId: 77,
      structuredInput: { title: 'LFU 缓存', schema: APPROX_CACHE_SCHEMA },
      modelId: 'gpt-4o-mini',
      promptVersion: APPROX_CACHE_PROMPT_VERSION,
    });
    assert.equal(below.hit, false);
    assert.equal(below.invalidateReason, 'below_threshold');
    assert.ok(below.candidate);
    assert.ok(below.score < APPROX_CACHE_HIT_THRESHOLD);

    await noteApproxCacheInvalidation({ cause: 'below_threshold', problemId: 77 });
    const after = getApproxCacheInvalidationEvents().length;
    assert.equal(after, before + 1);
    assert.equal(
      getApproxCacheInvalidationEvents().at(-1)?.cause,
      'below_threshold',
    );

    // 完全无候选的 miss（不同 problemId）仍允许无 invalidated
    const empty = lookupApproxCache({
      problemId: 99,
      structuredInput: { title: '无条目', schema: 'c41' },
      modelId: 'm',
      promptVersion: 'v',
    });
    assert.equal(empty.hit, false);
    assert.equal(empty.candidate, null);
    assert.equal(empty.invalidateReason, null);
  });
});
