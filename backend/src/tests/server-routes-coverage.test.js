/**
 * E152：server-express.js 历史行覆盖补测（题库 / 分类 / 审计 / 任务 / 管理面路由）。
 * 用例 ID 对齐 docs/test_cases.md §3.31（IT-BE-COV-01 ~ 15）。
 *
 * 约定：
 * - 以 BAGUJING_SKIP_LISTEN=1 导入单例 app，再在 127.0.0.1 随机端口自起 HTTP 监听，不联网；
 * - 隔离库为 os.tmpdir() 下的临时 SQLite，用后清理；绝不触碰仓库内 *.db / *.sqlite3；
 * - 上游模型一律 stub（仅 IT-BE-COV-15 经 invokeRoute 走 chat，且 fetch 被替换为本地 stub）。
 */
import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import sqlite3 from 'sqlite3';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { initCategorySchema, upsertCategory } from '../db/category-repo.js';
import { initProblemSchema, upsertProblem, countProblems } from '../db/problem-repo.js';
import { initProblemDetailSchema, upsertProblemDetail } from '../db/problem-detail-repo.js';
import { initMafSchema } from '../db/maf-repo.js';
import { initUserSchema } from '../db/user-repo.js';
import { hashPassword } from '../auth-password.js';
import {
  TEST_AUDIT_PATH,
  TEST_DB_PATH as HELPER_DB_PATH,
  TEST_JWT_SECRET,
  configureRouteTestEnv,
  installMockModelFetch,
  invokeRoute,
  makeTestToken,
  readAuditLines,
  restoreTestEnv,
  saveTestEnv,
} from './prompt-budget-route-helpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const MANIFEST_PATH = path.join(REPO_ROOT, '.agents/maf/maf_manifest.json');
const DASHBOARD_PATH = path.join(REPO_ROOT, '.agents/maf/dashboard/index.html');

/** 自有隔离库路径（与 helper 默认库区分，位于 os.tmpdir()）。 */
const DB_PATH = path.join(os.tmpdir(), `server-routes-cov-${process.pid}.sqlite3`);

/** 保存真实 fetch：IT-BE-COV-15 会临时替换 globalThis.fetch，本文件的 HTTP 客户端必须走真实实现。 */
const realFetch = globalThis.fetch;

const EXTRA_ENV_KEYS = ['AI_CLIENT_CREDENTIALS', 'AI_ALLOWED_ORIGINS'];
const savedEnv = saveTestEnv();
const savedExtraEnv = Object.fromEntries(EXTRA_ENV_KEYS.map((key) => [key, process.env[key]]));

let app;
let server;
let baseUrl;
let seedPool;
let passwordHashes;
const quiet = [];

/** 生成登录票 claims（与 /api/auth/login 签发形状一致）。 */
const signToken = (claims, options = { expiresIn: '1h' }) =>
  jwt.sign({ clientId: 'web', ...claims }, TEST_JWT_SECRET, options);
const studyToken = () => signToken({ id: 2, username: 'alice', role: 'user', permissions: ['study'] });
const adminToken = () => signToken({ id: 1, username: 'admin1', role: 'admin', permissions: ['chat_ai', 'study'] });

/** 向本地监听的 app 发请求，返回状态、头、原文与 JSON（解析失败为 undefined）。 */
async function api(method, url, { token, body, rawBody, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (rawBody !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = rawBody;
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await realFetch(`${baseUrl}${url}`, init);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, headers: res.headers, text, json };
}

const idsOf = (list) => list.map((item) => item.id);
const q = (value) => encodeURIComponent(value);

const CATEGORIES = [
  { id: 10, name: 'Java 基础', groupName: '基础', groupDesc: 'd', count: 2 },
  { id: 11, name: '算法', groupName: '基础', groupDesc: 'd', count: 0 },
  { id: 20, name: 'Redis', groupName: '中间件', groupDesc: 'd', count: 2 },
  { id: 21, name: 'MySQL', groupName: '中间件', groupDesc: 'd', count: 0 },
  { id: 30, name: '空白组', groupName: '   ', groupDesc: 'd', count: 0 },
];

const PROBLEMS = [
  { id: 1, groupId: 10, type: 1, brief_name: 'Array basics', count: 1, level: 1, freq: 0.001, keyPoints: ['数组'], companies: ['字节', '阿里'] },
  { id: 2, groupId: 10, type: 1, brief_name: 'LRU 缓存', count: 1, level: 2, freq: 0.03, keyPoints: ['链表', '哈希表'], companies: ['腾讯'] },
  { id: 3, groupId: 20, type: 1, brief_name: 'Redis 持久化', count: 1, level: 3, freq: 0.1, keyPoints: ['数组', '持久化'], companies: ['字节', '美团'] },
  { id: 4, groupId: 20, type: 1, brief_name: 'Redis 集群', count: 1, level: 1, freq: 0.02, keyPoints: ['集群'], companies: ['美团'] },
];

/** 建表并灌入固定种子（幂等，可在破坏性用例后重复调用恢复）。 */
async function seedAll(pool) {
  await initCategorySchema(pool);
  await initProblemSchema(pool);
  await initProblemDetailSchema(pool);
  await initMafSchema(pool);
  await initUserSchema(pool);
  for (const category of CATEGORIES) await upsertCategory(pool, category);
  for (const problem of PROBLEMS) await upsertProblem(pool, problem);
  // 仅 id=3 有详情：id=1 走「基础题行」回落路径，id=3 走「详情优先」路径
  await upsertProblemDetail(pool, { id: 3, group_id: 20, name: 'Redis 持久化', answer: '<p>detail</p>' });
  await pool.withConnection(async (db) => {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS ai_clients (
        client_id TEXT PRIMARY KEY,
        client_name TEXT,
        daily_token_limit INTEGER,
        daily_request_limit INTEGER
      );
      INSERT OR REPLACE INTO ai_clients (client_id, client_name, daily_token_limit, daily_request_limit)
      VALUES ('web', 'routes coverage client', 1000000, 10000);
    `);
    const users = [
      [1, 'admin1', passwordHashes.admin, 1, 'active'],
      [2, 'alice', passwordHashes.alice, 2, 'active'],
      [3, 'pend1', passwordHashes.pend1, 2, 'pending'],
      [4, 'pend2', passwordHashes.pend2, 2, 'pending'],
    ];
    for (const [id, username, hash, roleId, status] of users) {
      await db.run(
        `INSERT OR REPLACE INTO users (id, username, password_hash, role_id, status, preferences_json)
         VALUES (?, ?, ?, ?, ?, '{}')`,
        [id, username, hash, roleId, status],
      );
    }
  });
}

/** 在 seedPool 上执行 SQL 并返回全部行。 */
const dbAll = (sql, params = []) => seedPool.withConnection((db) => db.all(sql, params));
const dbRun = (sql, params = []) => seedPool.withConnection((db) => db.run(sql, params));

describe('E152 / IT-BE-COV: server-express 路由覆盖补测', () => {
  before(async () => {
    configureRouteTestEnv();
    process.env.SQLITE_DB = DB_PATH;
    process.env.AI_CLIENT_CREDENTIALS = 'web:routes-cov-secret';
    process.env.AI_ALLOWED_ORIGINS = 'http://localhost,http://127.0.0.1';
    for (const suffix of ['', '-shm', '-wal']) {
      try { fs.unlinkSync(`${DB_PATH}${suffix}`); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }

    // 路由与中间件每个请求都会 console.log/warn；静音以免淹没测试输出（不影响断言）
    quiet.push(mock.method(console, 'log', () => {}), mock.method(console, 'warn', () => {}));

    passwordHashes = {
      admin: await hashPassword('pw-admin', 4),
      alice: await hashPassword('pw-alice', 4),
      pend1: await hashPassword('pw-pend1', 4),
      pend2: await hashPassword('pw-pend2', 4),
    };
    seedPool = createSqlitePool({ filename: DB_PATH, max: 2 });
    await seedAll(seedPool);

    ({ app } = await import('../server-express.js'));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    // 预热：触发 getSqlitePool 单例完成建表/FTS 重建，后续用例不再受启动耗时影响
    const warm = await api('GET', '/api/category-groups', { token: studyToken() });
    assert.equal(warm.status, 200);
  });

  after(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await seedPool?.closeAll();
    for (const q0 of quiet) q0.mock.restore();
    restoreTestEnv(savedEnv);
    for (const key of EXTRA_ENV_KEYS) {
      if (savedExtraEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedExtraEnv[key];
    }
    for (const base of [DB_PATH, HELPER_DB_PATH]) {
      for (const suffix of ['', '-shm', '-wal']) {
        try { fs.unlinkSync(`${base}${suffix}`); } catch { /* ignore */ }
      }
    }
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
  });

  it('IT-BE-COV-01: GET /api/problems 分页、pageSize 夹取与透传过滤', async () => {
    const token = studyToken();
    const expectEnvelope = (res) => {
      assert.equal(res.status, 200);
      assert.equal(res.json.code, 0);
      assert.equal(res.json.message, 'success');
    };

    const a = await api('GET', '/api/problems?pageSize=2', { token });
    expectEnvelope(a);
    assert.equal(a.json.data.list.length, 2);
    assert.equal(a.json.data.pageSize, 2);
    assert.equal(a.json.data.total, 4);
    assert.equal(a.json.data.nextCursor, a.json.data.list.at(-1).id);
    assert.equal(a.json.data.total, await countProblems(seedPool, {}));

    const b = await api('GET', `/api/problems?pageSize=2&cursor=${a.json.data.nextCursor}`, { token });
    expectEnvelope(b);
    const overlap = idsOf(b.json.data.list).filter((id) => idsOf(a.json.data.list).includes(id));
    assert.deepEqual(overlap, []);
    assert.equal(b.json.data.list.length, 2);
    assert.equal(b.json.data.total, await countProblems(seedPool, {}));

    const sizes = [];
    for (const raw of ['0', 'abc', '1000']) {
      const c = await api('GET', `/api/problems?pageSize=${raw}`, { token });
      expectEnvelope(c);
      sizes.push(c.json.data.pageSize);
      assert.equal(c.json.data.total, await countProblems(seedPool, {}));
    }
    assert.deepEqual(sizes, [10, 10, 100]);

    const d = await api('GET', '/api/problems?category=10&level=2&freqRange=medium', { token });
    expectEnvelope(d);
    assert.deepEqual(idsOf(d.json.data.list), [2]);
    assert.equal(d.json.data.total, 1);
    assert.equal(
      d.json.data.total,
      await countProblems(seedPool, { categoryId: '10', level: '2', freqRange: 'medium' }),
    );

    const e = await api('GET', `/api/problems?keyword=lru&company=${q('腾讯')}&keyPoint=${q('链表')}`, { token });
    expectEnvelope(e);
    assert.deepEqual(idsOf(e.json.data.list), [2]);
    assert.equal(
      e.json.data.total,
      await countProblems(seedPool, { keyword: 'lru', company: '腾讯', keyPoint: '链表' }),
    );
  });

  it('IT-BE-COV-02: GET /api/problems/:id 命中与 404', async () => {
    const token = studyToken();
    const hit = await api('GET', '/api/problems/1', { token });
    assert.equal(hit.status, 200);
    assert.equal(hit.json.code, 0);
    assert.equal(hit.json.data.id, 1);
    // 无详情的 id=1 回落基础题行：带 briefName 字段
    assert.equal(hit.json.data.briefName, 'Array basics');

    // 有详情的 id=3 走详情优先路径：带 answer 字段
    const detail = await api('GET', '/api/problems/3', { token });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data.id, 3);
    assert.equal(detail.json.data.answer, '<p>detail</p>');

    const miss = await api('GET', '/api/problems/999', { token });
    assert.equal(miss.status, 404);
    assert.deepEqual(miss.json, { code: 404, message: 'Problem not found' });
  });

  it('IT-BE-COV-03: /api/problem-companies 与 /api/problem-keypoints', async () => {
    const token = studyToken();
    const companies = await api('GET', '/api/problem-companies', { token });
    const keypoints = await api('GET', '/api/problem-keypoints', { token });
    for (const res of [companies, keypoints]) {
      assert.equal(res.status, 200);
      assert.equal(res.json.code, 0);
      assert.ok(Array.isArray(res.json.data));
      assert.equal(new Set(res.json.data).size, res.json.data.length, '须去重');
    }
    for (const name of ['字节', '阿里', '腾讯', '美团']) {
      assert.ok(companies.json.data.includes(name), `companies 缺 ${name}`);
    }
    assert.equal(keypoints.json.data.filter((item) => item === '数组').length, 1);

    const scoped = await api('GET', '/api/problem-companies?category=20', { token });
    assert.equal(scoped.status, 200);
    assert.deepEqual([...scoped.json.data].sort(), ['字节', '美团'].sort());

    const scopedKp = await api('GET', '/api/problem-keypoints?category=20', { token });
    assert.equal(scopedKp.status, 200);
    assert.equal(scopedKp.json.code, 0);
    assert.equal(scopedKp.json.data.includes('链表'), false);
  });

  it('IT-BE-COV-04: /api/categories 多种分组入参等价与分页', async () => {
    const token = studyToken();
    const get = async (query) => {
      const res = await api('GET', `/api/categories?${query}`, { token });
      assert.equal(res.status, 200);
      assert.equal(res.json.code, 0);
      return res.json.data;
    };
    const idSet = (data) => [...idsOf(data.list)].sort((x, y) => x - y);

    const a = await get(`groupNames=${q('基础')}`);
    const b = await get(`${q('groupNames[]')}=${q('基础')}`);
    const c = await get(`groupName=${q('基础')}`);
    assert.deepEqual(idSet(a), [10, 11]);
    assert.deepEqual(idSet(b), idSet(a));
    assert.deepEqual(idSet(c), idSet(a));
    assert.equal(b.total, a.total);
    assert.equal(c.total, a.total);
    assert.equal(a.total, 2);

    const d = await get(`groupNames=${q('基础,中间件')}`);
    const e = await get(`groupNames=${q('基础')}&groupNames=${q('中间件')}`);
    assert.deepEqual(idSet(d), [10, 11, 20, 21]);
    assert.deepEqual(idSet(e), idSet(d));
    assert.equal(d.total, 4);
    assert.equal(e.total, d.total);

    const f = await get('pageSize=1');
    assert.equal(f.pageSize, 1);
    assert.equal(f.list.length, 1);
    assert.equal(f.nextCursor, f.list[0].id);

    const g = await get('keyword=redis');
    assert.deepEqual(idsOf(g.list), [20]);
    assert.equal(g.list[0].name, 'Redis');
    assert.equal(g.total, 1);
  });

  it('IT-BE-COV-05: /api/category-groups', async () => {
    const res = await api('GET', '/api/category-groups', { token: studyToken() });
    assert.equal(res.status, 200);
    assert.equal(res.json.code, 0);
    const groups = res.json.data;
    assert.ok(groups.includes('基础'));
    assert.ok(groups.includes('中间件'));
    assert.equal(groups.some((name) => String(name).trim() === ''), false, '不得含空白组名');
    assert.equal(new Set(groups).size, groups.length, '须去重');
    assert.deepEqual(groups, [...groups].sort(), '须升序');
  });

  it('IT-BE-COV-06: 数据层抛错统一 500 JSON，恢复建表后回到 200', async () => {
    const token = studyToken();
    const urls = [
      '/api/problems',
      '/api/problems/1',
      '/api/problem-companies',
      '/api/problem-keypoints',
      '/api/categories',
      '/api/category-groups',
    ];
    await dbRun('DROP TABLE problems');
    await dbRun('DROP TABLE categories');
    try {
      for (const url of urls) {
        const res = await api('GET', url, { token });
        assert.equal(res.status, 500, `${url} 应为 500`);
        assert.equal(res.json.code, 500);
        assert.equal(typeof res.json.message, 'string');
        assert.ok(res.json.message.length > 0);
      }
    } finally {
      await seedAll(seedPool);
    }
    for (const url of urls) {
      const res = await api('GET', url, { token });
      assert.equal(res.status, 200, `${url} 恢复后应为 200`);
      assert.equal(res.json.code, 0);
    }
  });

  it('IT-BE-COV-07: 题库/分类/任务路由鉴权拒绝，且数据层未被调用', async () => {
    const protectedRoutes = [
      ['GET', '/api/problems'],
      ['GET', '/api/problems/1'],
      ['GET', '/api/problem-companies'],
      ['GET', '/api/problem-keypoints'],
      ['GET', '/api/categories'],
      ['GET', '/api/category-groups'],
      ['GET', '/api/maf/missions'],
      ['POST', '/api/maf/missions/start', { missionId: 'rej' }],
      ['POST', '/api/maf/missions/rej/rounds/user', {}],
      ['POST', '/api/maf/missions/rej/rounds/feedback', {}],
      ['POST', '/api/maf/missions/rej/complete', {}],
    ];
    const expired = signToken(
      { id: 2, username: 'alice', role: 'user', permissions: ['study'], exp: Math.floor(Date.now() / 1000) - 60 },
      {},
    );
    const noStudy = signToken({ id: 2, username: 'alice', role: 'user', permissions: ['chat_ai'] });
    const dbBefore = await dbAll('SELECT mission_id FROM maf_mission_audits');

    // 经 sqlite3 原型统一计数：任何一次 all/get/run/exec/prepare 都意味着数据层被调用
    const spies = ['all', 'get', 'run', 'exec', 'prepare'].map((name) => mock.method(sqlite3.Database.prototype, name));
    const results = [];
    try {
      for (const [method, url, body] of protectedRoutes) {
        results.push({ kind: 'A', res: await api(method, url, { body }) });
        results.push({ kind: 'B-forged', res: await api(method, url, { body, token: 'forged.jwt.token' }) });
        results.push({ kind: 'B-expired', res: await api(method, url, { body, token: expired }) });
        results.push({ kind: 'C', res: await api(method, url, { body, token: noStudy }) });
      }
      const dbCalls = spies.reduce((sum, spy) => sum + spy.mock.callCount(), 0);
      assert.equal(dbCalls, 0, '拒绝路径不得触达数据层');

      // 对照组：合法请求必须被计数，证明探针本身有效
      const control = await api('GET', '/api/category-groups', { token: studyToken() });
      assert.equal(control.status, 200);
      assert.ok(spies.reduce((sum, spy) => sum + spy.mock.callCount(), 0) > 0, '探针对合法请求应有计数');
    } finally {
      for (const spy of spies) spy.mock.restore();
    }

    for (const { kind, res } of results) {
      if (kind === 'A') {
        assert.equal(res.status, 401);
        assert.deepEqual(res.json, { code: 401, message: 'Authentication required' });
      } else if (kind.startsWith('B')) {
        assert.equal(res.status, 403, kind);
        assert.deepEqual(res.json, { code: 403, message: 'Invalid or expired token' });
      } else {
        assert.equal(res.status, 403);
        assert.deepEqual(res.json, { code: 403, message: "Permission 'study' required" });
      }
    }
    assert.deepEqual(await dbAll('SELECT mission_id FROM maf_mission_audits'), dbBefore);
  });

  it('IT-BE-COV-08: GET /api/admin/audit-logs 分页与过滤', async () => {
    await dbRun('DELETE FROM ai_audit_logs');
    const rows = [
      ['r1', 'c1', 'allow', '2026-01-01 00:00:01'],
      ['r2', 'c1', 'reject', '2026-01-01 00:00:02'],
      ['r3', 'c2', 'allow', '2026-01-01 00:00:03'],
    ];
    for (const [requestId, clientId, decision, createdAt] of rows) {
      await dbRun(
        `INSERT INTO ai_audit_logs (request_id, client_id, decision, reason, created_at) VALUES (?, ?, ?, 'seed', ?)`,
        [requestId, clientId, decision, createdAt],
      );
    }
    const token = adminToken();

    const a = await api('GET', '/api/admin/audit-logs?limit=2', { token });
    assert.equal(a.status, 200);
    assert.equal(a.json.code, 0);
    assert.equal(a.json.data.logs.length, 2);
    assert.equal(a.json.data.total, 3);
    assert.deepEqual(a.json.data.logs.map((row) => row.request_id), ['r3', 'r2']);

    const b = await api('GET', '/api/admin/audit-logs?clientId=c1&decision=allow', { token });
    assert.equal(b.json.data.total, 1);
    assert.equal(b.json.data.logs[0].client_id, 'c1');
    assert.equal(b.json.data.logs[0].decision, 'allow');

    for (const raw of ['1000', 'abc']) {
      const c = await api('GET', `/api/admin/audit-logs?limit=${raw}`, { token });
      assert.equal(c.status, 200);
      assert.equal(c.json.data.logs.length, 3);
      assert.equal(c.json.data.total, 3);
    }

    const d = await api('GET', '/api/admin/audit-logs?limit=2&offset=2', { token });
    assert.equal(d.json.data.logs.length, 1);
    assert.equal(d.json.data.total, 3);
    assert.equal(d.json.data.logs[0].request_id, 'r1');
  });

  it('IT-BE-COV-09: 管理面接口仅 admin 可用', async () => {
    const study = studyToken();
    const pendingBefore = await dbAll(`SELECT id, status FROM users ORDER BY id`);

    const denied = [
      await api('GET', '/api/admin/audit-logs', { token: study }),
      await api('GET', '/api/admin/pending-users', { token: study }),
      await api('POST', '/api/admin/approve-user', { token: study, body: { userId: 4 } }),
    ];
    for (const res of denied) {
      assert.equal(res.status, 403);
      assert.deepEqual(res.json, { code: 403, message: 'Admin access required' });
    }
    assert.deepEqual(await dbAll(`SELECT id, status FROM users ORDER BY id`), pendingBefore);

    const admin = adminToken();
    const pending = await api('GET', '/api/admin/pending-users', { token: admin });
    assert.equal(pending.status, 200);
    assert.equal(pending.json.code, 0);
    const pendingIds = idsOf(pending.json.data);
    assert.ok(pendingIds.includes(3) && pendingIds.includes(4));

    const approve = await api('POST', '/api/admin/approve-user', { token: admin, body: { userId: 4 } });
    assert.equal(approve.status, 200);
    assert.deepEqual(approve.json, { code: 0, message: 'User approved' });
    const [row] = await dbAll(`SELECT status FROM users WHERE id = 4`);
    assert.equal(row.status, 'active');

    const after0 = await api('GET', '/api/admin/pending-users', { token: admin });
    const afterIds = idsOf(after0.json.data);
    assert.equal(afterIds.includes(4), false);
    assert.equal(afterIds.includes(3), true);
  });

  it('IT-BE-COV-10: 任务审计全链路路由', async () => {
    await dbRun('DELETE FROM maf_mission_audits');
    const token = studyToken();

    const a = await api('POST', '/api/maf/missions/start', { token, body: {} });
    assert.equal(a.status, 400);
    assert.deepEqual(a.json, { code: 400, message: 'missionId is required' });

    const b = await api('POST', '/api/maf/missions/start', { token, body: { missionId: 'm1' } });
    assert.equal(b.status, 200);
    assert.deepEqual(b.json, { code: 0, message: 'Mission started' });
    const [created] = await dbAll(`SELECT goal FROM maf_mission_audits WHERE mission_id = 'm1'`);
    assert.equal(created.goal, 'Untitled Mission');

    for (let i = 0; i < 2; i += 1) {
      const c = await api('POST', '/api/maf/missions/m1/rounds/user', { token, body: {} });
      assert.deepEqual(c.json, { code: 0, message: 'User round recorded' });
    }
    const d = await api('POST', '/api/maf/missions/m1/rounds/feedback', { token, body: {} });
    assert.deepEqual(d.json, { code: 0, message: 'Feedback round recorded' });
    const e = await api('POST', '/api/maf/missions/m1/complete', { token, body: {} });
    assert.deepEqual(e.json, { code: 0, message: 'Mission completed' });

    const f = await api('GET', '/api/maf/missions', { token });
    assert.equal(f.status, 200);
    assert.equal(f.json.code, 0);
    const m1 = f.json.data.find((row) => row.mission_id === 'm1');
    assert.ok(m1);
    assert.equal(m1.user_chat_rounds, 2);
    assert.equal(m1.feedback_rounds, 1);
    assert.equal(m1.status, 'completed');
  });

  it('IT-BE-COV-11: manifest / maf-dashboard 真实文件分支（按存在性选断言）与鉴权先行', async () => {
    const noAuth = await api('GET', '/api/maf/manifest');
    assert.equal(noAuth.status, 401, '鉴权先于读文件');

    const manifest = await api('GET', '/api/maf/manifest', { token: studyToken() });
    if (fs.existsSync(MANIFEST_PATH)) {
      assert.equal(manifest.status, 200);
      assert.deepEqual(manifest.json, JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')));
    } else {
      assert.equal(manifest.status, 404);
      assert.equal(manifest.json.code, 404);
      assert.equal(manifest.json.message, 'Manifest not found');
      assert.equal(typeof manifest.json.error, 'string');
    }

    const dashboard = await api('GET', '/maf-dashboard');
    if (fs.existsSync(DASHBOARD_PATH)) {
      assert.equal(dashboard.status, 200);
      assert.match(dashboard.headers.get('content-type'), /text\/html/);
      assert.equal(dashboard.text, fs.readFileSync(DASHBOARD_PATH, 'utf8'));
    } else {
      assert.equal(dashboard.status, 500);
      assert.match(dashboard.text, /Dashboard Access Error/);
    }
  });

  it('IT-BE-COV-11: 读文件失败 / 成功两条分支（stub fs.readFile，不改仓库文件）', async () => {
    const originalReadFile = fsPromises.readFile;
    const isMafTarget = (file) => /maf_manifest\.json$|dashboard[\\/]index\.html$/.test(String(file));
    const token = studyToken();

    const failing = mock.method(fsPromises, 'readFile', async (file, ...rest) => {
      if (isMafTarget(file)) throw Object.assign(new Error('ENOENT: stub missing'), { code: 'ENOENT' });
      return originalReadFile(file, ...rest);
    });
    const errorSpy = mock.method(console, 'error', () => {});
    try {
      const manifest = await api('GET', '/api/maf/manifest', { token });
      assert.equal(manifest.status, 404);
      assert.equal(manifest.json.code, 404);
      assert.equal(manifest.json.message, 'Manifest not found');
      assert.match(manifest.json.error, /ENOENT/);

      const dashboard = await api('GET', '/maf-dashboard');
      assert.equal(dashboard.status, 500);
      assert.match(dashboard.text, /Dashboard Access Error/);
    } finally {
      failing.mock.restore();
      errorSpy.mock.restore();
    }

    const ok = mock.method(fsPromises, 'readFile', async (file, ...rest) => {
      if (/maf_manifest\.json$/.test(String(file))) return '{"stub":true}';
      if (/index\.html$/.test(String(file)) && isMafTarget(file)) return '<html>stub dashboard</html>';
      return originalReadFile(file, ...rest);
    });
    try {
      const manifest = await api('GET', '/api/maf/manifest', { token });
      assert.equal(manifest.status, 200);
      assert.deepEqual(manifest.json, { stub: true });

      const dashboard = await api('GET', '/maf-dashboard');
      assert.equal(dashboard.status, 200);
      assert.match(dashboard.headers.get('content-type'), /text\/html/);
      assert.equal(dashboard.text, '<html>stub dashboard</html>');
    } finally {
      ok.mock.restore();
    }
  });

  it('IT-BE-COV-12: 用户偏好写库', async () => {
    const token = studyToken();
    const body = { fontSize: 18, preferences: ['a'] };
    const othersBefore = await dbAll(`SELECT id, preferences_json FROM users WHERE id <> 2 ORDER BY id`);

    const res = await api('POST', '/api/user/preferences', { token, body });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { code: 0, message: 'Preferences updated' });

    const [row] = await dbAll(`SELECT preferences_json FROM users WHERE id = 2`);
    assert.equal(row.preferences_json, JSON.stringify(body));
    assert.deepEqual(await dbAll(`SELECT id, preferences_json FROM users WHERE id <> 2 ORDER BY id`), othersBefore);

    const profile = await api('GET', '/api/user/profile', { token });
    assert.equal(profile.status, 200);
    assert.deepEqual(profile.json.data.preferences, body);
    assert.equal(profile.json.data.username, 'alice');
    assert.equal(profile.json.data.status, 'active');
  });

  it('IT-BE-COV-13: 注册写库失败 500、待审批账号登录 401', async () => {
    // B：待审批用户用正确口令登录
    const pending = await api('POST', '/api/auth/login', { body: { username: 'pend1', password: 'pw-pend1' } });
    assert.equal(pending.status, 401);
    assert.deepEqual(pending.json, { code: 401, message: 'Account is pending approval' });
    assert.equal(pending.text.includes('"token"'), false);

    // A：users 表缺失 → getUserByUsername 抛错 → 500
    await dbRun('DROP TABLE users');
    try {
      const res = await api('POST', '/api/auth/register', { body: { username: 'u1', password: 'p1' } });
      assert.equal(res.status, 500);
      assert.equal(res.json.code, 500);
      assert.equal(typeof res.json.message, 'string');
      assert.ok(res.json.message.length > 0);
    } finally {
      await seedAll(seedPool);
    }
  });

  it('IT-BE-COV-14: 全局错误兜底返回 JSON', async () => {
    const errorSpy = mock.method(console, 'error', () => {});
    try {
      // A：非法 JSON body → body-parser 400
      const bad = await api('POST', '/api/auth/register', { rawBody: '{bad' });
      assert.equal(bad.status, 400);
      assert.equal(bad.json.code, 400);
      assert.equal(typeof bad.json.message, 'string');
      assert.ok(bad.json.message.length > 0);
      assert.match(bad.headers.get('content-type'), /application\/json/);
      assert.deepEqual(Object.keys(bad.json).sort(), ['code', 'message']);

      // B：任务表缺失，路由无 try/catch，错误经 asyncHandler 进兜底
      await dbRun('DROP TABLE maf_mission_audits');
      try {
        const res = await api('GET', '/api/maf/missions', { token: studyToken() });
        assert.equal(res.status, 500);
        assert.equal(res.json.code, 500);
        assert.equal(typeof res.json.message, 'string');
        assert.ok(res.json.message.length > 0);
        assert.match(res.headers.get('content-type'), /application\/json/);
        assert.deepEqual(Object.keys(res.json).sort(), ['code', 'message']);
        assert.equal(res.text.includes('stack'), false);
      } finally {
        await seedAll(seedPool);
      }
      assert.equal(errorSpy.mock.callCount() >= 2, true, '兜底须记录错误日志');

      // 进程未崩溃：同一服务仍可响应
      const health = await api('GET', '/api/health');
      assert.equal(health.status, 200);
    } finally {
      errorSpy.mock.restore();
    }
  });

  it('IT-BE-COV-15: chat 预算保留长度超限的 SSE 早退', async () => {
    const modelCalls = [];
    const restoreFetch = installMockModelFetch(modelCalls);
    const savedMaxChars = process.env.AI_PROMPT_MAX_CHARS;
    process.env.AI_PROMPT_MAX_CHARS = '10';
    try {
      await dbRun('DELETE FROM ai_audit_logs');
      try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }

      const response = await invokeRoute(app, '/api/chat', { message: '请解释缓存穿透' }, { token: makeTestToken() });
      assert.equal(response.statusCode, 200);
      const frames = response.callOrder.filter((entry) => entry.op === 'write').map((entry) => entry.data);
      assert.ok(
        frames.includes(
          'data: {"type":"error","message":"Prompt budget maxChars is smaller than system and question reserved length"}\n\n',
        ),
        `SSE 须含预算错误帧，实际: ${JSON.stringify(frames)}`,
      );

      const [audit] = await readAuditLines(1);
      assert.equal(audit.reason, 'prompt_budget_reserved_exceeds_max');
      assert.equal(audit.upstreamReached, false);
      assert.equal(modelCalls.length, 0, '模型 stream 调用次数须为 0');

      // SQL 审计为异步入库：轮询等待落库，避免 after() 清库时仍有在途写入
      const deadline = Date.now() + 3000;
      let sqlRows = [];
      while (Date.now() < deadline && sqlRows.length === 0) {
        sqlRows = await dbAll(`SELECT reason, upstream_reached FROM ai_audit_logs WHERE reason = 'prompt_budget_reserved_exceeds_max'`);
        if (sqlRows.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(sqlRows.length, 1);
      assert.equal(sqlRows[0].upstream_reached, 0);
    } finally {
      restoreFetch();
      if (savedMaxChars === undefined) delete process.env.AI_PROMPT_MAX_CHARS;
      else process.env.AI_PROMPT_MAX_CHARS = savedMaxChars;
    }
  });
});
