import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { initCategorySchema, upsertCategory } from '../db/category-repo.js';
import { initProblemSchema, upsertProblem } from '../db/problem-repo.js';
import {
  PROBLEMS_FTS_TABLE,
  rebuildProblemsFts,
  setRagSqlTap,
} from '../rag-fts.js';
import {
  RAG_SCORE_TITLE,
  RAG_SCORE_KEYPOINTS,
  RAG_SCORE_CATEGORY_BOOST,
  RAG_TOP_K,
  scoreRagSnippet,
  scoreRagSnippets,
  rerankRagSnippets,
} from '../rag-rank.js';
import { buildPromptMessages, promptBudget } from '../prompt-budget.js';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_SRC = path.dirname(SRC_DIR);
const TEST_DB_PATH = path.join(os.tmpdir(), `rag-rerank-${process.pid}.sqlite3`);
const TEST_ENV_KEYS = [
  'BAGUJING_SKIP_LISTEN',
  'ENABLE_SQLITE',
  'SQLITE_DB',
  'JWT_SECRET',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_MODEL',
  'AI_REQUIRE_SIGNED_HEADERS',
  'RAG_SCORE_TITLE',
  'RAG_SCORE_KEYPOINTS',
  'RAG_SCORE_CATEGORY_BOOST',
  'RAG_TOP_K',
  'AI_RAG_TOP_K',
  'AI_MAX_SNIPPETS',
];

const savedEnv = Object.fromEntries(TEST_ENV_KEYS.map((key) => [key, process.env[key]]));

// 清理临时 SQLite 文件。
function removeDbFiles() {
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${TEST_DB_PATH}${suffix}`); } catch { /* ignore */ }
  }
}

// 写入可区分标题强度、分类 LIKE、置顶题的 S26 fixture。
async function seedRerankFixture() {
  removeDbFiles();
  const pool = createSqlitePool({ filename: TEST_DB_PATH, max: 1 });
  await initCategorySchema(pool);
  await initProblemSchema(pool);

  await upsertCategory(pool, {
    id: 7,
    name: '缓存分类',
    groupName: '后端',
    groupDesc: '分类描述',
    count: 10,
  });
  await upsertCategory(pool, {
    id: 8,
    name: '其它分类',
    groupName: '后端',
    groupDesc: '其它',
    count: 5,
  });

  // 统一汇总：标题含「缓存」的题 + name 含「缓存」的分类
  await upsertProblem(pool, {
    id: 1,
    groupId: 7,
    type: 1,
    brief_name: '缓存穿透怎么处理',
    keyPoints: ['布隆过滤器'],
    companies: [],
  });
  await upsertProblem(pool, {
    id: 2,
    groupId: 7,
    type: 1,
    brief_name: '高并发限流',
    keyPoints: ['本地缓存'],
    companies: [],
  });

  // 置顶 / 去重题 42（标题可被关键字命中）
  await upsertProblem(pool, {
    id: 42,
    groupId: 7,
    type: 1,
    brief_name: '缓存关键字置顶题',
    keyPoints: ['调度'],
    companies: [],
  });
  await upsertProblem(pool, {
    id: 43,
    groupId: 7,
    type: 1,
    brief_name: '分布式锁实现',
    keyPoints: ['Redlock'],
    companies: [],
  });

  // >6 条可命中「排序关键字」：强标题优先，倒序插入避免盲截断碰巧正确
  for (let i = 20; i >= 10; i -= 1) {
    await upsertProblem(pool, {
      id: i,
      groupId: 7,
      type: 1,
      brief_name: i >= 17 ? `排序关键字标题强${i}` : `排序关键字弱标题${i}`,
      keyPoints: i >= 17 ? [`排序关键字额外要点${i}`] : [`其它${i}`],
      companies: [],
    });
  }

  await rebuildProblemsFts(pool);
  await pool.closeAll();
}

let buildRagContext;
let sqlLog;

describe('S26: FTS/LIKE 召回后本地规则 rerank 与 topK', () => {
  before(async () => {
    for (const key of TEST_ENV_KEYS) delete process.env[key];
    process.env.BAGUJING_SKIP_LISTEN = '1';
    process.env.ENABLE_SQLITE = 'true';
    process.env.SQLITE_DB = TEST_DB_PATH;
    process.env.JWT_SECRET = 'rag-rerank-unit-secret';
    process.env.OPENAI_API_KEY = 'sk-rag-rerank-test';
    process.env.OPENAI_BASE_URL = 'http://rag-rerank.invalid/v1';
    process.env.OPENAI_MODEL = 'gpt-4o-mini';
    process.env.AI_REQUIRE_SIGNED_HEADERS = 'false';

    await seedRerankFixture();
    ({ buildRagContext } = await import('../server-express.js'));
  });

  beforeEach(() => {
    sqlLog = [];
    setRagSqlTap((sql) => {
      sqlLog.push(String(sql));
    });
  });

  after(() => {
    setRagSqlTap(null);
    for (const key of TEST_ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    removeDbFiles();
  });

  it('UT-RAG-RERANK-01: 流水线：汇总候选 → 规则 rerank → 再 topK', async () => {
    sqlLog.length = 0;
    const snippets = await buildRagContext({ message: '排序关键字' });
    assert.ok(snippets.length <= RAG_TOP_K);
    assert.equal(snippets.length, RAG_TOP_K);

    const recallSql = sqlLog.filter((sql) =>
      (/\bMATCH\b/i.test(sql) && /problems_fts/i.test(sql))
      || (/FROM\s+problems\b/i.test(sql) && /LIKE/i.test(sql)),
    );
    assert.ok(recallSql.length >= 1);
    // 召回 SQL 不得用 LIMIT=topK 盲截断替代 rerank
    assert.equal(
      recallSql.some((sql) => /LIMIT\s+6\b/.test(sql) && !/LIMIT\s+32\b/.test(sql)),
      false,
    );

    const problems = snippets.filter((s) => s.type === 'problem');
    const scores = problems.map((s) => scoreRagSnippet(s, '排序关键字'));
    for (let i = 1; i < scores.length; i += 1) {
      assert.ok(scores[i - 1] >= scores[i]);
    }
    assert.ok(scores[0] >= RAG_SCORE_TITLE);
    assert.notDeepEqual(
      problems.map((s) => Number(s.id)),
      [20, 19, 18, 17, 16, 15],
    );
  });

  it('UT-RAG-RERANK-02: 统一汇总：FTS problem + LIKE category 同池打分', async () => {
    const snippets = await buildRagContext({ message: '缓存' });
    const problemP = snippets.find((s) => s.type === 'problem' && Number(s.id) === 1);
    const categoryC = snippets.find((s) => s.type === 'category' && Number(s.id) === 7);
    assert.ok(problemP);
    assert.ok(categoryC);

    const scoreP = scoreRagSnippet(problemP, '缓存');
    const scoreC = scoreRagSnippet(categoryC, '缓存');
    const indexP = snippets.findIndex((s) => s.type === 'problem' && Number(s.id) === 1);
    const indexC = snippets.findIndex((s) => s.type === 'category' && Number(s.id) === 7);
    if (scoreP !== scoreC) {
      assert.equal(indexP < indexC, scoreP > scoreC);
    }
    // 不得固定「全部 problem 在前、全部 category 在后」覆盖分数序：仅要点命中的 problem 应排在标题命中的 category 之后
    const onlyKp = snippets.find((s) => s.type === 'problem' && Number(s.id) === 2);
    if (onlyKp && categoryC) {
      assert.ok(
        snippets.findIndex((s) => s.type === 'category' && Number(s.id) === 7)
        < snippets.findIndex((s) => s.type === 'problem' && Number(s.id) === 2),
      );
    }
  });

  it('UT-RAG-RERANK-03: 分值常量写死：TITLE=100 / KEYPOINTS=10 / BOOST=1', () => {
    assert.equal(RAG_SCORE_TITLE, 100);
    assert.equal(RAG_SCORE_KEYPOINTS, 10);
    assert.equal(RAG_SCORE_CATEGORY_BOOST, 1);
    assert.ok(RAG_SCORE_TITLE > RAG_SCORE_KEYPOINTS);
    assert.ok(RAG_SCORE_KEYPOINTS > RAG_SCORE_CATEGORY_BOOST);

    process.env.RAG_SCORE_TITLE = '999';
    process.env.RAG_SCORE_KEYPOINTS = '888';
    process.env.RAG_SCORE_CATEGORY_BOOST = '777';

    const titleHit = {
      type: 'problem',
      id: 1,
      brief_name: '缓存穿透',
      keyPoints: [],
      category: 7,
    };
    const kpHit = {
      type: 'problem',
      id: 2,
      brief_name: '无关',
      keyPoints: ['缓存'],
      category: 8,
    };
    const boostOnly = {
      type: 'problem',
      id: 3,
      brief_name: '无关',
      keyPoints: [],
      category: 7,
    };
    assert.equal(scoreRagSnippet(titleHit, '缓存', 7), RAG_SCORE_TITLE + RAG_SCORE_CATEGORY_BOOST);
    assert.equal(scoreRagSnippet(kpHit, '缓存', 7), RAG_SCORE_KEYPOINTS);
    assert.equal(scoreRagSnippet(boostOnly, '缓存', 7), RAG_SCORE_CATEGORY_BOOST);
    assert.equal(RAG_SCORE_TITLE, 100);
    assert.equal(RAG_SCORE_KEYPOINTS, 10);
    assert.equal(RAG_SCORE_CATEGORY_BOOST, 1);

    delete process.env.RAG_SCORE_TITLE;
    delete process.env.RAG_SCORE_KEYPOINTS;
    delete process.env.RAG_SCORE_CATEGORY_BOOST;
  });

  it('UT-RAG-RERANK-04: topK 写死为 6：截断在 rerank 之后', () => {
    assert.equal(RAG_TOP_K, 6);
    process.env.RAG_TOP_K = '100';
    process.env.AI_RAG_TOP_K = '100';
    process.env.AI_MAX_SNIPPETS = '100';

    const candidates = [];
    for (let i = 0; i < 8; i += 1) {
      candidates.push({
        type: 'problem',
        id: 100 + i,
        // 前 6 条标题命中；后 2 条无任何命中 → 被 topK 裁掉
        brief_name: i < 6 ? `截断关键字标题${i}` : `完全无关标题${i}`,
        keyPoints: i < 6 ? [`截断关键字要点${i}`] : [`其它${i}`],
        category: 1,
      });
    }
    const out = rerankRagSnippets(candidates, { query: '截断关键字' });
    assert.equal(out.length, 6);
    assert.equal(out.some((s) => Number(s.id) >= 106), false);
    assert.deepEqual(out.map((s) => Number(s.id)).sort((a, b) => a - b), [100, 101, 102, 103, 104, 105]);
    assert.equal(RAG_TOP_K, 6);

    delete process.env.RAG_TOP_K;
    delete process.env.AI_RAG_TOP_K;
    delete process.env.AI_MAX_SNIPPETS;
  });

  it('UT-RAG-RERANK-05: FTS 异常 LIKE 回退后仍 rerank+topK', async () => {
    const pool = createSqlitePool({ filename: TEST_DB_PATH, max: 1 });
    await pool.withConnection((db) => db.exec(`DROP TABLE IF EXISTS ${PROBLEMS_FTS_TABLE}`));
    await pool.closeAll();

    sqlLog.length = 0;
    let snippets;
    await assert.doesNotReject(async () => {
      snippets = await buildRagContext({ message: '排序关键字' });
    });
    assert.ok(Array.isArray(snippets));
    assert.ok(snippets.length <= RAG_TOP_K);
    assert.ok(sqlLog.some((sql) => /FROM\s+problems\b/i.test(sql) && /LIKE/i.test(sql)));

    const problems = snippets.filter((s) => s.type === 'problem');
    const scores = problems.map((s) => scoreRagSnippet(s, '排序关键字'));
    for (let i = 1; i < scores.length; i += 1) {
      assert.ok(scores[i - 1] >= scores[i]);
    }

    const restore = createSqlitePool({ filename: TEST_DB_PATH, max: 1 });
    await rebuildProblemsFts(restore);
    await restore.closeAll();
  });

  it('UT-RAG-RERANK-06: 去重：主键条与关键字召回同一 id 只留一条', async () => {
    const snippets = await buildRagContext({
      message: '缓存关键字',
      problemId: 42,
    });
    assert.equal(snippets[0]?.type, 'problem');
    assert.equal(Number(snippets[0]?.id), 42);
    assert.equal(
      snippets.filter((s) => s.type === 'problem' && Number(s.id) === 42).length,
      1,
    );
    assert.ok(snippets.length <= RAG_TOP_K);
  });

  it('UT-RAG-RERANK-07: 对外输出剥离内部 score', async () => {
    const ranked = scoreRagSnippets([
      { type: 'problem', id: 1, brief_name: '缓存', keyPoints: [], category: 1 },
    ], { query: '缓存' });
    assert.equal(typeof ranked[0].score, 'number');

    const snippets = await buildRagContext({ message: '缓存' });
    assert.ok(snippets.length >= 1);
    for (const item of snippets) {
      assert.equal(Object.hasOwn(item, 'score'), false);
      assert.equal(JSON.stringify(item).includes('"score"'), false);
    }
  });

  it('UT-RAG-RERANK-08: 不做：无向量 / 无外部重排 / 无在线学习 / 无模型打分', async () => {
    const sources = [
      fs.readFileSync(path.join(BACKEND_SRC, 'rag-rank.js'), 'utf8'),
      fs.readFileSync(path.join(BACKEND_SRC, 'server-express.js'), 'utf8'),
      fs.readFileSync(path.join(BACKEND_SRC, 'rag-fts.js'), 'utf8'),
    ].join('\n');
    assert.doesNotMatch(sources, /embedding|openai\.embeddings|vectordb|rerankUrl|external.?rerank/i);
    assert.doesNotMatch(sources, /online.?learn|learningWeights/i);
    assert.match(sources, /rerankRagSnippets/);
    // 打分/rerank 模块本身不得拉主聊天模型
    assert.doesNotMatch(
      fs.readFileSync(path.join(BACKEND_SRC, 'rag-rank.js'), 'utf8'),
      /getLlmModel|\.invoke\(|\.stream\(|createLlmModel/,
    );

    // stub getLlmModel / invoke / stream：打分路径触达则计数 + 抛错
    const llmCalls = { getLlmModel: 0, invoke: 0, stream: 0 };
    const stubModel = {
      invoke: async () => {
        llmCalls.invoke += 1;
        throw new Error('打分路径禁止 invoke');
      },
      stream: async () => {
        llmCalls.stream += 1;
        throw new Error('打分路径禁止 stream');
      },
    };
    const getLlmModel = () => {
      llmCalls.getLlmModel += 1;
      return stubModel;
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      // invoke/stream 最终会走 fetch；打分路径不得触达上游
      llmCalls.invoke += 1;
      llmCalls.stream += 1;
      throw new Error('打分路径禁止上游 LLM/网络');
    };

    try {
      const candidates = [
        { type: 'problem', id: 1, brief_name: '缓存穿透', keyPoints: [], category: 7 },
        { type: 'category', id: 7, name: '缓存分类', groupDesc: '描述' },
        { type: 'problem', id: 2, brief_name: '限流', keyPoints: ['本地缓存'], category: 7 },
      ];
      scoreRagSnippets(candidates, { query: '缓存' });
      rerankRagSnippets(candidates, { query: '缓存' });
      sqlLog.length = 0;
      await buildRagContext({ message: '缓存' });
      assert.equal(sqlLog.some((sql) => /embedding|vector/i.test(sql)), false);

      // 打分路径上游 LLM 调用次数均为 0（未走 getLlmModel/invoke/stream）
      assert.equal(llmCalls.getLlmModel, 0);
      assert.equal(llmCalls.invoke, 0);
      assert.equal(llmCalls.stream, 0);
      // 证明 stub 可观测：主动触达后计数增加
      getLlmModel();
      assert.equal(llmCalls.getLlmModel, 1);
      await assert.rejects(() => stubModel.invoke([]));
      await assert.rejects(() => stubModel.stream([]));
      assert.equal(llmCalls.invoke, 1);
      assert.equal(llmCalls.stream, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('UT-RAG-RERANK-09: 不做：不修改 C1 预算器职责边界', () => {
    const budgetSrc = fs.readFileSync(path.join(BACKEND_SRC, 'prompt-budget.js'), 'utf8');
    assert.doesNotMatch(budgetSrc, /scoreRagSnippets|rerankRagSnippets|RAG_SCORE_|RAG_TOP_K|embedding/);

    const high = {
      type: 'problem',
      id: 201,
      brief_name: '预算高分关键字题',
      keyPoints: ['预算高分关键字补充'],
      category: 1,
    };
    const low = {
      type: 'problem',
      id: 202,
      brief_name: '预算低分无关题',
      keyPoints: ['预算高分关键字仅要点'],
      category: 1,
    };
    const ordered = rerankRagSnippets([low, high], { query: '预算高分关键字' });
    assert.equal(Number(ordered[0].id), 201);

    const systemPrompt = '你是助手。';
    const question = '请简答';
    const reserved = systemPrompt.length + question.length + 80;
    const hBullet = `- #201 预算高分关键字题：预算高分关键字补充`;
    const tightMax = reserved + hBullet.length + 12;
    const assembled = buildPromptMessages({
      systemPrompt,
      questionLabel: '题目：',
      question,
      contextLabel: '上下文：',
      snippets: ordered,
      budget: { maxDescChars: promptBudget.maxDescChars, maxChars: tightMax },
    });
    assert.ok(assembled.context.includes('预算高分关键字题'));
    assert.equal(assembled.context.includes('预算低分无关题'), false);
  });

  it('UT-RAG-RERANK-10: residual：不要求召回质量阈值或向量混排', () => {
    const backlog = fs.readFileSync(
      path.join(BACKEND_SRC, '../../docs/backlog.md'),
      'utf8',
    );
    const section = backlog.slice(backlog.indexOf('### S26'), backlog.indexOf('### S27'));
    assert.match(section, /本地规则 rerank/);
    assert.match(section, /residual[\s\S]*向量混排/);
    assert.doesNotMatch(
      fs.readFileSync(path.join(BACKEND_SRC, 'rag-rank.js'), 'utf8'),
      /quality.?threshold|expandRecall|vectorMix|hybridVector/i,
    );
  });

  it('UT-RAG-RERANK-11: 同分 tie-break 稳定可复现', () => {
    // tie-break：原召回下标稳定排序，再按 id 字符串升序（见 rag-rank.js）
    const a = {
      type: 'problem',
      id: 50,
      brief_name: '同分标题命中甲',
      keyPoints: [],
      category: 1,
    };
    const b = {
      type: 'problem',
      id: 51,
      brief_name: '同分标题命中乙',
      keyPoints: [],
      category: 1,
    };
    const ranked1 = scoreRagSnippets([b, a], { query: '同分标题' });
    const ranked2 = scoreRagSnippets([b, a], { query: '同分标题' });
    assert.deepEqual(ranked1.map((s) => s.id), ranked2.map((s) => s.id));
    // 同分时保持原召回下标：输入 [b,a] 则 b 先于 a
    assert.deepEqual(ranked1.map((s) => Number(s.id)), [51, 50]);

    const shuffled = scoreRagSnippets([a, b], { query: '同分标题' });
    assert.deepEqual(shuffled.map((s) => Number(s.id)), [50, 51]);
  });

  it('UT-RAG-RERANK-12: 短 query 不进入关键字召回 rerank 池', async () => {
    for (const message of ['', 'a']) {
      sqlLog.length = 0;
      const snippets = await buildRagContext({ message });
      assert.equal(sqlLog.some((sql) => /\bMATCH\b/i.test(sql) && /problems_fts/i.test(sql)), false);
      assert.equal(sqlLog.some((sql) => /LIKE/i.test(sql) && /brief_name|categories/i.test(sql)), false);
      assert.equal(
        snippets.some((s) => String(s.brief_name || s.name || '').includes('排序关键字')),
        false,
      );
    }

    const withPin = await buildRagContext({ message: 'a', problemId: 42 });
    assert.equal(Number(withPin[0]?.id), 42);
    assert.ok(withPin.length <= RAG_TOP_K);
  });
});
