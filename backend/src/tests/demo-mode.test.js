/**
 * @file demo-mode.test.js
 * @description 离线 Demo 模式（DEMO_MODE=true）单元测试与路由集成测试
 */
import { after, before, beforeEach, afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import jwt from 'jsonwebtoken';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { initCategorySchema, upsertCategory } from '../db/category-repo.js';
import { initProblemSchema, upsertProblem } from '../db/problem-repo.js';
import { initProblemDetailSchema, upsertProblemDetail, getProblemDetailById } from '../db/problem-detail-repo.js';
import { initUserSchema, getUserByUsername } from '../db/user-repo.js';
import {
  DEMO_USERNAME,
  getDemoPassword,
  buildDemoChatMarkdown,
  buildDemoGeneratedAnswer,
  isDemoMode,
  splitMarkdownIntoChunks,
} from '../demo-mode.js';

const DEMO_TEST_DB = path.join(os.tmpdir(), `bagujing-demo-test-${process.pid}.sqlite3`);
const DEMO_TEST_AUDIT = path.join(os.tmpdir(), `bagujing-demo-audit-${process.pid}.ndjson`);
const TEST_JWT_SECRET = 'bagujing-secret-2026';

const ENV_KEYS = [
  'BAGUJING_SKIP_LISTEN',
  'ENABLE_SQLITE',
  'SQLITE_DB',
  'JWT_SECRET',
  'OPENAI_API_KEY',
  'DEMO_MODE',
  'DEMO_ACCESS_CODE',
  'AI_REQUIRE_SIGNED_HEADERS',
  'AI_AUDIT_FILE_PATH',
  'AI_RATE_LIMIT_CLIENT_PER_MINUTE',
  'AI_RATE_LIMIT_CLIENT_PER_HOUR',
  'AI_RATE_LIMIT_IP_PER_MINUTE',
  'AI_MAX_CONCURRENCY_PER_CLIENT',
  'AI_DAILY_REQUEST_LIMIT_PER_CLIENT',
  'AI_DAILY_TOKEN_LIMIT_PER_CLIENT',
  'AI_GLOBAL_DAILY_REQUEST_LIMIT',
  'AI_GLOBAL_DAILY_TOKEN_LIMIT',
];

const savedEnv = {};

function cleanupTempFiles() {
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${DEMO_TEST_DB}${suffix}`); } catch { /* ignore */ }
  }
  try { fs.unlinkSync(DEMO_TEST_AUDIT); } catch { /* ignore */ }
}

function invokeApp(app, { method = 'GET', url = '/', body = undefined, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
    req.method = method;
    req.url = url;
    req.path = url.split('?')[0];
    req.originalUrl = url;
    req.headers = {
      ...(payload ? {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(payload)),
      } : {}),
      ...headers,
    };
    req.socket = { remoteAddress: '127.0.0.1' };
    req.ip = '127.0.0.1';
    req.connection = req.socket;

    const responseHeaders = new Map();
    const chunks = [];
    const res = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      locals: {},
      setHeader(name, value) {
        responseHeaders.set(String(name).toLowerCase(), value);
      },
      set(name, value) {
        this.setHeader(name, value);
        return this;
      },
      getHeader(name) {
        return responseHeaders.get(String(name).toLowerCase());
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      write(chunk) {
        this.headersSent = true;
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        return true;
      },
      json(data) {
        this.setHeader('content-type', 'application/json');
        this.headersSent = true;
        this.writableEnded = true;
        resolve({
          status: this.statusCode,
          headers: responseHeaders,
          body: data,
          text: JSON.stringify(data),
        });
        return this;
      },
      send(data) {
        this.headersSent = true;
        this.writableEnded = true;
        resolve({
          status: this.statusCode,
          headers: responseHeaders,
          body: data,
          text: typeof data === 'string' ? data : JSON.stringify(data),
        });
        return this;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        this.headersSent = true;
        this.writableEnded = true;
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: this.statusCode,
          headers: responseHeaders,
          text,
        });
      },
      on() { return this; },
      once() { return this; },
      emit() { return false; },
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

describe('DEMO_MODE 离线演示模式', () => {
  let app;

  before(async () => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
    cleanupTempFiles();

    // 预建隔离临时库（含样例分类、题目及一条无答案详情）
    const pool = createSqlitePool({ filename: DEMO_TEST_DB, max: 1 });
    await initCategorySchema(pool);
    await initProblemSchema(pool);
    await initProblemDetailSchema(pool);
    await initUserSchema(pool);
    await upsertCategory(pool, {
      id: 1001,
      name: '前端核心与工程实践',
      groupName: '前端开发',
      groupDesc: '离线样例分类',
      type: 1,
      count: 1,
      ac: 0,
      nc: 0,
    });
    await upsertProblem(pool, {
      id: 10007,
      groupId: 1001,
      type: 1,
      brief_name: '高并发场景下接口限流算法对比',
      count: 1,
      level: 2,
      freq: 0.81,
      keyPoints: ['令牌桶', '滑动窗口'],
      companies: ['通用技术栈'],
    });
    await upsertProblemDetail(pool, {
      id: 10007,
      group_id: 1001,
      name: '高并发场景下接口限流算法对比',
      answer: '',
      kps: ['令牌桶', '滑动窗口'],
      years: ['2026'],
      corps: ['通用技术栈'],
    });
    await pool.closeAll();

    process.env.BAGUJING_SKIP_LISTEN = '1';
    process.env.ENABLE_SQLITE = 'true';
    process.env.SQLITE_DB = DEMO_TEST_DB;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    delete process.env.OPENAI_API_KEY;
    process.env.DEMO_MODE = 'true';
    process.env.AI_REQUIRE_SIGNED_HEADERS = 'false';
    process.env.AI_AUDIT_FILE_PATH = DEMO_TEST_AUDIT;
    process.env.AI_RATE_LIMIT_CLIENT_PER_MINUTE = '1000';
    process.env.AI_RATE_LIMIT_CLIENT_PER_HOUR = '10000';
    process.env.AI_RATE_LIMIT_IP_PER_MINUTE = '1000';
    process.env.AI_MAX_CONCURRENCY_PER_CLIENT = '100';
    process.env.AI_DAILY_REQUEST_LIMIT_PER_CLIENT = '10000';
    process.env.AI_DAILY_TOKEN_LIMIT_PER_CLIENT = '1000000';
    process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT = '100000';
    process.env.AI_GLOBAL_DAILY_TOKEN_LIMIT = '10000000';

    const mod = await import('../server-express.js');
    app = mod.app;
  });

  after(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    cleanupTempFiles();
  });

  beforeEach(() => {
    process.env.DEMO_MODE = 'true';
    delete process.env.OPENAI_API_KEY;
  });

  afterEach(() => {
    process.env.DEMO_MODE = 'true';
  });

  it('isDemoMode 仅在 DEMO_MODE === "true" 时返回 true', () => {
    process.env.DEMO_MODE = 'true';
    assert.equal(isDemoMode(), true);
    process.env.DEMO_MODE = 'false';
    assert.equal(isDemoMode(), false);
    delete process.env.DEMO_MODE;
    assert.equal(isDemoMode(), false);
  });

  it('buildDemoChatMarkdown 与 splitMarkdownIntoChunks 生成完整 Markdown 分片', () => {
    const md = buildDemoChatMarkdown({
      message: '解释事件循环',
      snippets: [{ title: 'JavaScript 事件循环' }],
    });
    assert.match(md, /离线 Demo 模式/);
    assert.match(md, /解释事件循环/);
    assert.match(md, /JavaScript 事件循环/);
    assert.match(md, /```js/);

    const chunks = splitMarkdownIntoChunks(md, 20);
    assert.ok(chunks.length > 1);
    assert.equal(chunks.join(''), md);
  });

  it('buildDemoGeneratedAnswer 返回合法三字段结构', () => {
    const ans = buildDemoGeneratedAnswer({
      title: 'Redis 缓存雪崩',
      keyPoints: ['随机过期时间', '熔断降级'],
    });
    assert.match(ans.summary, /Redis 缓存雪崩/);
    assert.equal(ans.keyPoints.length, 2);
    assert.ok(ans.nextStep.length > 0);
  });

  it('GET /api/health 正确透出 demoMode 状态', async () => {
    process.env.DEMO_ACCESS_CODE = `local-demo-${process.pid}`;
    process.env.DEMO_MODE = 'true';
    const resOn = await invokeApp(app, { method: 'GET', url: '/api/health' });
    assert.equal(resOn.status, 200);
    assert.equal(resOn.body.ok, true);
    assert.equal(resOn.body.demoMode, true);

    process.env.DEMO_MODE = 'false';
    const resOff = await invokeApp(app, { method: 'GET', url: '/api/health' });
    assert.equal(resOff.status, 200);
    assert.deepEqual(resOff.body, { ok: true, service: 'devask-api' });
  });

  it('已有 demo 账号时，登录会把密码对齐到当前 DEMO_ACCESS_CODE', async () => {
    const previousCode = process.env.DEMO_ACCESS_CODE;
    try {
      process.env.DEMO_ACCESS_CODE = 'demo-access-old';
      const created = await invokeApp(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { username: DEMO_USERNAME, password: 'demo-access-old' },
      });
      assert.equal(created.status, 200);

      process.env.DEMO_ACCESS_CODE = 'demo-access-new';
      const rotated = await invokeApp(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { username: DEMO_USERNAME, password: 'demo-access-new' },
      });
      assert.equal(rotated.status, 200);
      assert.equal(rotated.body.code, 0);
      assert.ok(rotated.body.data.token);

      const stale = await invokeApp(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { username: DEMO_USERNAME, password: 'demo-access-old' },
      });
      assert.equal(stale.status, 401);
      assert.equal(stale.body.message, 'Invalid username or password');
    } finally {
      if (previousCode === undefined) delete process.env.DEMO_ACCESS_CODE;
      else process.env.DEMO_ACCESS_CODE = previousCode;
    }
  });

  it('DEMO_MODE=true 自动初始化体验账号并可正常登录', async () => {
    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: DEMO_USERNAME, password: getDemoPassword() },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.code, 0);
    assert.ok(res.body.data.token);
    assert.equal(res.body.data.user.username, DEMO_USERNAME);

    const decoded = jwt.verify(res.body.data.token, TEST_JWT_SECRET);
    assert.ok(decoded.permissions.includes('chat_ai'));
    assert.ok(decoded.permissions.includes('study'));

    const checkPool = createSqlitePool({ filename: DEMO_TEST_DB, max: 1 });
    const row = await getUserByUsername(checkPool, DEMO_USERNAME);
    await checkPool.closeAll();
    assert.equal(row.status, 'active');
  });

  it('DEMO_MODE=true 且无 OPENAI_API_KEY 时，POST /api/chat 返回流式 Markdown SSE', async () => {
    const loginRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: DEMO_USERNAME, password: getDemoPassword() },
    });
    const token = loginRes.body.data.token;

    const chatRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/chat',
      headers: { authorization: `Bearer ${token}` },
      body: { message: '请讲解令牌桶限流', context: { problemId: 10007 } },
    });
    assert.equal(chatRes.status, 200);
    assert.match(chatRes.headers.get('content-type') || '', /text\/event-stream/);

    const events = chatRes.text
      .split('\n\n')
      .map((block) => block.trim())
      .filter((block) => block.startsWith('data:'))
      .map((block) => JSON.parse(block.slice(5).trim()));

    assert.equal(events[0].type, 'context');
    const deltas = events.filter((ev) => ev.type === 'delta');
    assert.ok(deltas.length > 1, '应分片推送多个 delta 模拟打字机');
    const fullText = deltas.map((d) => d.text).join('');
    assert.match(fullText, /离线 Demo 模式/);
    assert.match(fullText, /令牌桶限流/);
    assert.equal(events[events.length - 1].type, 'done');
  });

  it('DEMO_MODE=true 且无 OPENAI_API_KEY 时，POST /api/problems/:id/answer/generate 返回 Mock 结构化解析并入库', async () => {
    const loginRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: DEMO_USERNAME, password: getDemoPassword() },
    });
    const token = loginRes.body.data.token;

    const genRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/problems/10007/answer/generate',
      headers: { authorization: `Bearer ${token}` },
      body: {},
    });
    assert.equal(genRes.status, 200);
    assert.equal(genRes.body.code, 0);
    assert.equal(genRes.body.data.demoMode, true);
    assert.match(genRes.body.data.summary, /离线 Demo 解析/);
    assert.ok(Array.isArray(genRes.body.data.keyPoints));
    assert.ok(genRes.body.data.nextStep);

    const checkPool = createSqlitePool({ filename: DEMO_TEST_DB, max: 1 });
    const detail = await getProblemDetailById(checkPool, 10007);
    await checkPool.closeAll();
    assert.ok(detail.answer.includes('离线 Demo 解析'));
  });
});
