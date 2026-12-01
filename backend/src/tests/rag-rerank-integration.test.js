import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { initCategorySchema, upsertCategory } from '../db/category-repo.js';
import { initProblemSchema, upsertProblem } from '../db/problem-repo.js';
import { initProblemDetailSchema, upsertProblemDetail } from '../db/problem-detail-repo.js';
import { PROBLEMS_FTS_TABLE, rebuildProblemsFts, setRagSqlTap } from '../rag-fts.js';
import { RAG_TOP_K, scoreRagSnippet } from '../rag-rank.js';
import {
  TEST_AUDIT_PATH,
  TEST_DB_PATH,
  TEST_JWT_SECRET,
  configureRouteTestEnv,
  installMockModelFetch,
  invokeRoute as invokeRouteHelper,
  readAuditLines,
  removeTestFiles,
  restoreTestEnv,
  saveTestEnv,
} from './prompt-budget-route-helpers.js';

const BACKEND_SRC = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const savedEnv = saveTestEnv();
let app;
let restoreFetch;
let modelCalls;
let sqlLog;

// 写入 ≥7 条可命中题、分类同关键字、置顶题的 S26 集成 fixture。
async function seedRerankIntegrationDatabase() {
  removeTestFiles();
  const pool = createSqlitePool({ filename: TEST_DB_PATH, max: 1 });
  await initCategorySchema(pool);
  await initProblemSchema(pool);
  await initProblemDetailSchema(pool);
  await pool.withConnection((db) => db.exec(`
    CREATE TABLE IF NOT EXISTS ai_clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT,
      daily_token_limit INTEGER,
      daily_request_limit INTEGER
    );
    INSERT OR REPLACE INTO ai_clients (
      client_id, client_name, daily_token_limit, daily_request_limit
    ) VALUES ('web', 'RAG rerank IT client', 1000000, 10000);
  `));

  await upsertCategory(pool, {
    id: 1,
    name: '缓存分类名',
    groupName: '服务端',
    groupDesc: '短分类描述',
    count: 10,
  });

  // IT-RAG-RERANK-03：problem 标题与 category name 同含关键字「缓存」
  await upsertProblem(pool, {
    id: 301,
    groupId: 1,
    type: 1,
    brief_name: '缓存穿透怎么处理',
    keyPoints: ['布隆过滤器'],
    companies: [],
  });
  // 仅要点命中：用于证明同池序不是「先全部 problem 再全部 category」
  await upsertProblem(pool, {
    id: 302,
    groupId: 1,
    type: 1,
    brief_name: '高并发限流',
    keyPoints: ['本地缓存'],
    companies: [],
  });

  // 队首强标题 / 队尾弱标题（同一关键字「重排关键字」）
  for (let i = 0; i < 8; i += 1) {
    await upsertProblem(pool, {
      id: 501 + i,
      groupId: 1,
      type: 1,
      brief_name: i < 3
        ? `重排关键字标题强${i}`
        : `重排关键字弱标题${i}`,
      keyPoints: i < 3 ? [`重排关键字要点${i}`] : [`其它${i}`],
      companies: [],
    });
  }

  await upsertProblem(pool, {
    id: 201,
    groupId: 1,
    type: 1,
    brief_name: '预算高分关键字题',
    keyPoints: ['预算高分关键字补充'],
    companies: [],
  });
  await upsertProblem(pool, {
    id: 202,
    groupId: 1,
    type: 1,
    brief_name: '预算低分无关题',
    keyPoints: ['预算高分关键字仅要点'],
    companies: [],
  });

  await upsertProblem(pool, {
    id: 42,
    groupId: 1,
    type: 1,
    brief_name: '重排关键字置顶题',
    keyPoints: ['调度'],
    companies: [],
  });
  await upsertProblemDetail(pool, {
    id: 42,
    group_id: 1,
    name: '重排关键字置顶题',
  });

  await rebuildProblemsFts(pool);
  await pool.closeAll();
}

// 生成带 chat_ai / study 的测试 JWT。
function makeToken(permissions = ['chat_ai', 'study']) {
  return jwt.sign({
    id: 1,
    username: 'rag-rerank-tester',
    role: 'admin',
    permissions,
    clientId: 'web',
  }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

// 经 app.handle 打真实路由。
function invokeRoute(route, body, options = {}) {
  return invokeRouteHelper(app, route, body, {
    ...options,
    token: options.token ?? makeToken(options.permissions),
  });
}

// 解析 SSE data 帧。
function getSseEvents(response) {
  return response.callOrder
    .filter((entry) => entry.op === 'write')
    .map((entry) => JSON.parse(entry.data.slice('data: '.length)));
}

describe('S26: 本地规则 rerank + topK 与 chat SSE / C1 集成', () => {
  before(async () => {
    configureRouteTestEnv();
    process.env.AI_PROMPT_MAX_CHARS = '8000';
    process.env.AI_PROMPT_MAX_DESC_CHARS = '240';

    await seedRerankIntegrationDatabase();
    ({ app } = await import('../server-express.js'));
    modelCalls = [];
    restoreFetch = installMockModelFetch(modelCalls);
  });

  beforeEach(() => {
    modelCalls.length = 0;
    sqlLog = [];
    setRagSqlTap((sql) => {
      sqlLog.push(String(sql));
    });
    process.env.AI_PROMPT_MAX_CHARS = '8000';
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
  });

  after(() => {
    setRagSqlTap(null);
    restoreFetch?.();
    restoreTestEnv(savedEnv);
    removeTestFiles();
  });

  it('IT-RAG-RERANK-01: chat：FTS 召回经 rerank+topK 后进 SSE 与 prompt', async () => {
    const keyword = '重排关键字';
    const response = await invokeRoute('/api/chat', { message: keyword });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'text/event-stream; charset=utf-8');

    const events = getSseEvents(response);
    assert.deepEqual(events.map((e) => e.type), ['context', 'delta', 'done']);
    const snippets = events[0].snippets;
    assert.ok(Array.isArray(snippets));
    assert.ok(snippets.length <= RAG_TOP_K);
    assert.ok(snippets.length >= 1);
    for (const item of snippets) {
      assert.equal(Object.hasOwn(item, 'score'), false);
    }

    const problems = snippets.filter((s) => s.type === 'problem');
    const scores = problems.map((s) => scoreRagSnippet(s, keyword));
    for (let i = 1; i < scores.length; i += 1) {
      assert.ok(scores[i - 1] >= scores[i]);
    }

    assert.equal(modelCalls.length, 1);
    const contextContent = modelCalls[0].messages[1].content;
    if (problems.length >= 2) {
      const firstName = problems[0].brief_name;
      const lastName = problems[problems.length - 1].brief_name;
      if (firstName && lastName && firstName !== lastName) {
        assert.ok(contextContent.indexOf(firstName) <= contextContent.indexOf(lastName));
      }
    }

    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'stream_done');
  });

  it('IT-RAG-RERANK-02: FTS 失败 LIKE 回退：SSE 仍为 rerank 后 topK', async () => {
    const pool = createSqlitePool({ filename: TEST_DB_PATH, max: 1 });
    await pool.withConnection((db) => db.exec(`DROP TABLE IF EXISTS ${PROBLEMS_FTS_TABLE}`));
    await pool.closeAll();

    sqlLog.length = 0;
    const response = await invokeRoute('/api/chat', { message: '重排关键字' });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'text/event-stream; charset=utf-8');
    const events = getSseEvents(response);
    assert.deepEqual(events.map((e) => e.type), ['context', 'delta', 'done']);

    assert.ok(sqlLog.some((sql) => /FROM\s+problems\b/i.test(sql) && /LIKE/i.test(sql)));
    const snippets = events[0].snippets;
    assert.ok(snippets.length <= RAG_TOP_K);
    const problems = snippets.filter((s) => s.type === 'problem');
    const scores = problems.map((s) => scoreRagSnippet(s, '重排关键字'));
    for (let i = 1; i < scores.length; i += 1) {
      assert.ok(scores[i - 1] >= scores[i]);
    }
    assert.equal(modelCalls.length, 1);
    const [audit] = await readAuditLines(1);
    assert.equal(audit.reason, 'stream_done');

    const restore = createSqlitePool({ filename: TEST_DB_PATH, max: 1 });
    await rebuildProblemsFts(restore);
    await restore.closeAll();
  });

  it('IT-RAG-RERANK-03: 汇总 categories LIKE + problems FTS 后同池排序可见', async () => {
    const keyword = '缓存';
    const response = await invokeRoute('/api/chat', { message: keyword });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'text/event-stream; charset=utf-8');
    const events = getSseEvents(response);
    assert.deepEqual(events.map((e) => e.type), ['context', 'delta', 'done']);

    const snippets = events[0].snippets;
    assert.ok(Array.isArray(snippets));
    assert.ok(snippets.length <= RAG_TOP_K);

    const problemP = snippets.find((s) => s.type === 'problem' && Number(s.id) === 301);
    const categoryC = snippets.find((s) => s.type === 'category' && Number(s.id) === 1);
    assert.ok(problemP, 'SSE snippets 须同时含标题命中关键字的 problem');
    assert.ok(categoryC, 'SSE snippets 须同时含 name 命中关键字的 category');

    const scoreP = scoreRagSnippet(problemP, keyword);
    const scoreC = scoreRagSnippet(categoryC, keyword);
    const indexP = snippets.findIndex((s) => s.type === 'problem' && Number(s.id) === 301);
    const indexC = snippets.findIndex((s) => s.type === 'category' && Number(s.id) === 1);
    if (scoreP !== scoreC) {
      assert.equal(indexP < indexC, scoreP > scoreC);
    }
    // 不是客户端/type 桶序：标题命中的 category 应排在仅要点命中的 problem 之前
    const onlyKpIdx = snippets.findIndex((s) => s.type === 'problem' && Number(s.id) === 302);
    if (onlyKpIdx >= 0) {
      assert.ok(indexC < onlyKpIdx);
      assert.ok(scoreRagSnippet(categoryC, keyword) > scoreRagSnippet(snippets[onlyKpIdx], keyword));
    }

    assert.equal(modelCalls.length, 1);
    const contextContent = modelCalls[0].messages[1].content;
    // 二者均保留在上游 context 槽时，bullet 相对序与 SSE snippets 一致
    const pMarker = problemP.brief_name;
    const cMarker = categoryC.name;
    const pInCtx = contextContent.includes(pMarker);
    const cInCtx = contextContent.includes(cMarker);
    if (pInCtx && cInCtx) {
      assert.equal(
        contextContent.indexOf(pMarker) < contextContent.indexOf(cMarker),
        indexP < indexC,
      );
    }
  });

  it('IT-RAG-RERANK-04: C1 只消费 topK 后列表：收紧预算从队尾丢', async () => {
    const wide = await invokeRoute('/api/chat', { message: '预算高分关键字' });
    const wideEvents = getSseEvents(wide);
    const wideSnippets = wideEvents[0].snippets;
    const indexH = wideSnippets.findIndex((s) => Number(s.id) === 201);
    const indexL = wideSnippets.findIndex((s) => Number(s.id) === 202);
    assert.ok(indexH >= 0 && indexL >= 0);
    assert.ok(indexH < indexL);

    const wideContext = modelCalls[0].messages[1].content;
    const hMarker = '预算高分关键字题';
    const lMarker = '预算低分无关题';
    assert.ok(wideContext.includes(hMarker));
    assert.ok(wideContext.includes(lMarker));

    const systemLen = modelCalls[0].messages[0].content.length;
    const userLen = modelCalls[0].messages[2].content.length;
    const hBulletLine = wideContext.split('\n').find((line) => line.includes(hMarker));
    const emptyWrap = '相关背景知识片段（可参考）：\n<context>\n\n</context>'.length;
    process.env.AI_PROMPT_MAX_CHARS = String(systemLen + userLen + emptyWrap + hBulletLine.length + 8);

    modelCalls.length = 0;
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }

    const tight = await invokeRoute('/api/chat', { message: '预算高分关键字' });
    assert.equal(tight.statusCode, 200);
    const tightEvents = getSseEvents(tight);
    assert.deepEqual(tightEvents.map((e) => e.type), ['context', 'delta', 'done']);
    const tightSnippets = tightEvents[0].snippets;
    const tightIndexH = tightSnippets.findIndex((s) => Number(s.id) === 201);
    const tightIndexL = tightSnippets.findIndex((s) => Number(s.id) === 202);
    assert.ok(tightIndexH >= 0);
    if (tightIndexL >= 0) assert.ok(tightIndexH < tightIndexL);

    assert.equal(modelCalls.length, 1);
    const tightContext = modelCalls[0].messages[1].content;
    assert.ok(tightContext.includes(hMarker));
    assert.equal(tightContext.includes(lMarker), false);
  });

  it('IT-RAG-RERANK-05: problemId 置顶占用 topK 一席且无重复', async () => {
    const response = await invokeRoute('/api/chat', {
      message: '重排关键字',
      context: { problemId: 42 },
    });
    assert.equal(response.statusCode, 200);
    const events = getSseEvents(response);
    const snippets = events[0].snippets;
    assert.equal(snippets[0]?.type, 'problem');
    assert.equal(Number(snippets[0]?.id), 42);
    assert.equal(
      snippets.filter((s) => s.type === 'problem' && Number(s.id) === 42).length,
      1,
    );
    assert.ok(snippets.length <= RAG_TOP_K);

    assert.equal(modelCalls.length, 1);
    const contextContent = modelCalls[0].messages[1].content;
    assert.ok(contextContent.includes('#42') || contextContent.includes('重排关键字置顶题'));
  });

  it('IT-RAG-RERANK-06: generate 路径：不因 S26 引入模型/向量 rerank', async () => {
    const response = await invokeRoute('/api/problems/42/answer/generate', { force: true });
    assert.equal(response.statusCode, 200);
    const jsonEntry = response.callOrder.find((entry) => entry.op === 'json');
    assert.equal(jsonEntry?.payload?.code, 0);
    assert.equal(jsonEntry?.payload?.data?.cached, false);

    const invokeCalls = modelCalls.filter((c) => !c.stream);
    const streamCalls = modelCalls.filter((c) => c.stream);
    assert.equal(invokeCalls.length, 1);
    assert.equal(streamCalls.length, 0);
    assert.equal(
      sqlLog.some((sql) => /embedding|vector/i.test(sql)),
      false,
    );
  });

  it('SEC-RAG-RERANK-01: 客户端不得注入 score / topK / 向量或外部重排开关', async () => {
    const keyword = '重排关键字';
    const baseline = await invokeRoute('/api/chat', { message: keyword });
    const baselineSnippets = getSseEvents(baseline)[0].snippets;
    const baselineIds = baselineSnippets.map((s) => String(s.id));
    assert.ok(baselineSnippets.length <= RAG_TOP_K);

    modelCalls.length = 0;
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }

    const forged = await invokeRoute('/api/chat', {
      message: keyword,
      snippets: [{ type: 'problem', id: 99999, brief_name: '伪造高分', score: 9999 }],
      scores: { 501: 0 },
      topK: 100,
      maxSnippets: 100,
      useVector: true,
      rerankUrl: 'http://evil.invalid/rerank',
      disableRerank: true,
      learningWeights: { title: 0 },
      context: {
        snippets: [{ type: 'problem', id: 99999, brief_name: '伪造高分', score: 9999 }],
        topK: 100,
      },
    });
    assert.equal(forged.statusCode, 200);
    const events = getSseEvents(forged);
    assert.deepEqual(events.map((e) => e.type), ['context', 'delta', 'done']);
    const snippets = events[0].snippets;
    assert.equal(snippets.some((s) => Number(s.id) === 99999), false);
    assert.ok(snippets.length <= RAG_TOP_K);
    assert.deepEqual(snippets.map((s) => String(s.id)), baselineIds);
    assert.equal(modelCalls.length, 1);
    assert.equal(sqlLog.some((sql) => /evil\.invalid|embedding/i.test(sql)), false);
  });

  it('SEC-RAG-RERANK-02: 不做 / residual 边界（集成侧）', () => {
    const backlog = fs.readFileSync(path.join(BACKEND_SRC, '../../docs/backlog.md'), 'utf8');
    const section = backlog.slice(backlog.indexOf('### S26'), backlog.indexOf('### S27'));
    assert.match(section, /不做[\s\S]*向量索引/);
    assert.match(section, /不做[\s\S]*C1/);
    assert.match(section, /residual[\s\S]*向量混排/);
    const rankSrc = fs.readFileSync(path.join(BACKEND_SRC, 'rag-rank.js'), 'utf8');
    assert.doesNotMatch(rankSrc, /qualityThreshold|vectorMix|externalRerank/i);
  });
});
