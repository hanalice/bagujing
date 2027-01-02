import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import 'dotenv/config';
import { createAiGuard, extractUpstreamUsage, readStreamChunkWithTimeout } from './security/ai-guard.js';
import { enforceBootSecrets } from './boot-secrets.js';
import fs from 'node:fs/promises';
import Redis from 'ioredis';
import { SystemMessage, HumanMessage, AIMessage } from "@langchain/core/messages";
import { buildPromptMessages, promptBudget, PROMPT_BUDGET_ERROR_RESERVED } from './prompt-budget.js';
import { normalizeChatHistory, CHAT_HISTORY_WINDOW } from './chat-history.js';
import { scoreRagSnippets, rerankRagSnippets, RAG_TOP_K } from './rag-rank.js';
import {
  rebuildProblemsFts,
  searchProblemsFts,
  searchProblemsLike,
  PROBLEMS_FTS_TABLE,
  noteRagSql,
} from './rag-fts.js';
import { createLlmModel, createLlmModelForBaseUrl } from './llm.js';
import {
  DEMO_USERNAME,
  getDemoPassword,
  buildDemoGeneratedAnswer,
  isDemoMode,
  streamDemoChatSse,
} from './demo-mode.js';
import { invokeWithRetry } from './upstream-retry.js';
import { classifyChatStreamFailure } from './chat-failure.js';
import {
  getUpstreamCircuit,
  isCircuitOpenError,
  runWithUpstreamCircuit,
} from './upstream-circuit.js';
import {
  invokeWithBaseUrlFailover,
  streamWithBaseUrlFailover,
} from './upstream-failover.js';
import {
  GENERATE_ANSWER_SYSTEM_PROMPT,
  parseGeneratedAnswerJson,
  serializeStructuredAnswer,
} from './answer-structured-json.js';
import {
  APPROX_CACHE_PROMPT_VERSION,
  APPROX_CACHE_SCHEMA,
  hasPersonalizedGenerateInput,
  isApproxCacheEnabled,
  lookupApproxCache,
  noteApproxCacheInvalidation,
  peekApproxCacheCandidate,
  putApproxCacheEntry,
  resolveApproxGenerationModelId,
} from './answer-approx-cache.js';

import { createSqlitePool } from './db/sqlite-pool.js';
import { initCategorySchema, listCategories, countCategories, listCategoryGroupNames } from './db/category-repo.js';
import { initProblemSchema, getProblemById, getProblemRawById, listProblems, countProblems, listProblemCompanies, listProblemKeyPoints } from './db/problem-repo.js';
import { initProblemDetailSchema, getProblemDetailById, upsertProblemAnswerById } from './db/problem-detail-repo.js';
import { initMafSchema, createMissionAudit, incrementUserChatRound, incrementFeedbackRound, finalizeMission, listMissionAudits } from './db/maf-repo.js';
import {
  initUserSchema,
  registerUser,
  getUserByUsername,
  getUserById,
  listPendingUsers,
  approveUser,
  updateUserPreferences,
  updateUserPasswordHash,
  getPermissionsByRole,
  ensureDemoUser,
} from './db/user-repo.js';
import { hashPassword, verifyPasswordAndMaybeMigrate } from './auth-password.js';
import jwt from 'jsonwebtoken';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// --- Auth System ---
const JWT_SECRET = process.env.JWT_SECRET || 'bagujing-secret-2026';

const aiGuard = createAiGuard({ jwtSecret: JWT_SECRET });
app.aiGuard = aiGuard;
if (process.env.REDIS_URL) {
  aiGuard.redis = new Redis(process.env.REDIS_URL);
}

const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

let sqlitePoolPromise;

async function getSqlitePool() {
  const isSqliteEnabled = process.env.ENABLE_SQLITE === 'true';
  if (!isSqliteEnabled) return null;

  if (!sqlitePoolPromise) {
    const filename = process.env.SQLITE_DB
      ? String(process.env.SQLITE_DB)
      : path.join(__dirname, '../db/bagujing.dev.sqlite3');

    const pool = createSqlitePool({ filename, max: 4 });
    aiGuard.dbPool = pool; // Inject pool into guard
    sqlitePoolPromise = (async () => {
      await initCategorySchema(pool);
      await initProblemSchema(pool);
      // C22：启动时从 problems 全量重建 FTS5 虚表（失败不阻断启动，查询侧仍可 LIKE）。
      try {
        await rebuildProblemsFts(pool);
      } catch (err) {
        console.warn('[BOOT] problems FTS rebuild failed, LIKE fallback remains available:', err?.message || err);
      }
      await initProblemDetailSchema(pool);
      await initMafSchema(pool);
      await initUserSchema(pool);
      await ensureDemoAccountIfNeeded(pool);
      return pool;
    })();
  }

  return sqlitePoolPromise;
}

function getLlmDefaults() {
  return {
    maxCompletionTokens: aiGuard.config.maxCompletionTokens,
    upstreamTimeoutMs: aiGuard.config.upstreamTimeoutMs,
  };
}

function getLlmModel(guardContext, role) {
  return createLlmModel(guardContext, getLlmDefaults(), role);
}

/**
 * DEMO_MODE 下确保体验账号存在，且密码与当前 DEMO_ACCESS_CODE 一致。
 * run-demo.sh 每次启动都会打印新访问码；若库里仍是上一次的哈希，本次访问码登录会 401。
 */
async function ensureDemoAccountIfNeeded(pool) {
  if (!isDemoMode() || !pool) return;
  const demoPass = getDemoPassword();
  if (!demoPass) return;
  const existing = await getUserByUsername(pool, DEMO_USERNAME);
  if (!existing) {
    await ensureDemoUser(pool, {
      username: DEMO_USERNAME,
      passwordHash: await hashPassword(demoPass),
    });
    return;
  }
  const passwordOk = await verifyPasswordAndMaybeMigrate({
    password: demoPass,
    storedHash: existing.password_hash,
    userId: existing.id,
    updatePasswordHash: (id, newHash) => updateUserPasswordHash(pool, id, newHash),
  });
  if (!passwordOk) {
    await updateUserPasswordHash(pool, existing.id, await hashPassword(demoPass));
  }
  if (existing.status !== 'active') {
    await approveUser(pool, existing.id);
  }
}

// 中间件
app.use((req, res, next) => {
  const requestId = req.header('x-request-id') || randomUUID();
  res.setHeader('X-Request-Id', requestId);

  const start = Date.now();
  const logOnce = () => {
    const ms = Date.now() - start;
    console.log(`[${requestId}] ${req.method} ${req.originalUrl} -> ${res.statusCode} ${ms}ms`);
  };

  res.once('finish', logOnce);
  res.once('close', logOnce);
  next();
});

app.use(cors(aiGuard.corsOptions));
app.use(express.json()); // 解析 JSON body

/**
 * 部署探活接口：供本机部署脚本、Nginx 与运维巡检使用，不鉴权、不访问数据库。
 */
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const payload = { ok: true, service: 'devask-api' };
  if (isDemoMode()) {
    payload.demoMode = true;
  }
  res.json(payload);
});

const authenticateToken = asyncHandler(async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ code: 401, message: 'Authentication required' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      const requestId = res.getHeader('X-Request-Id') || '-';
      console.warn(`[${requestId}] 403: Invalid or expired token`, err.message);
      return res.status(403).json({ code: 403, message: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
});

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    const requestId = res.getHeader('X-Request-Id') || '-';
    console.warn(`[${requestId}] 403: Admin access required. User role: ${req.user?.role}`);
    return res.status(403).json({ code: 403, message: 'Admin access required' });
  }
  next();
};

const requirePermission = (permission) => (req, res, next) => {
  if (!req.user?.permissions?.includes(permission)) {
    const requestId = res.getHeader('X-Request-Id') || '-';
    console.warn(`[${requestId}] 403: Permission '${permission}' required. User permissions: ${JSON.stringify(req.user?.permissions || [])}`);
    return res.status(403).json({ code: 403, message: `Permission '${permission}' required` });
  }
  next();
};

app.post('/api/auth/register', asyncHandler(async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ code: 400, message: 'Username and password required' });

  const pool = await getSqlitePool();
  try {
    const existing = await getUserByUsername(pool, username);
    if (existing) return res.status(400).json({ code: 400, message: 'Username already exists' });

    // D51：新注册写入 bcryptjs，禁止无盐 sha256
    await registerUser(pool, { username, passwordHash: await hashPassword(password) });
    res.json({ code: 0, message: 'Registration successful. Waiting for admin approval.' });
  } catch (err) {
    res.status(500).json({ code: 500, message: err.message });
  }
}));

app.post('/api/auth/login', asyncHandler(async (req, res) => {
  const { username, password } = req.body;
  const pool = await getSqlitePool();
  await ensureDemoAccountIfNeeded(pool);

  const user = await getUserByUsername(pool, username);
  // D51：先 bcrypt 再回退旧 sha256；命中旧哈希则懒迁移写回
  const passwordOk = user
    ? await verifyPasswordAndMaybeMigrate({
      password,
      storedHash: user.password_hash,
      userId: user.id,
      updatePasswordHash: (id, newHash) => updateUserPasswordHash(pool, id, newHash),
    })
    : false;
  if (!user || !passwordOk) {
    return res.status(401).json({ code: 401, message: 'Invalid username or password' });
  }

  if (user.status !== 'active') {
    return res.status(401).json({ code: 401, message: 'Account is pending approval' });
  }

  const permissions = await getPermissionsByRole(pool, user.role_id);
  const token = jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role_name,
      permissions: permissions.map(p => p.name),
      clientId: 'web' // Ensure AI Guard recognizes user session
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.json({
    code: 0,
    data: {
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role_name,
        preferences: JSON.parse(user.preferences_json || '{}')
      }
    }
  });
}));

app.get('/api/user/profile', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const pool = await getSqlitePool();
  const user = await getUserById(pool, req.user.id);
  if (!user) return res.status(404).json({ code: 404, message: 'User not found' });

  // Load permissions
  const permissions = await getPermissionsByRole(pool, user.role_id);

  res.json({
    code: 0,
    data: {
      username: user.username,
      role: user.role_name,
      status: user.status,
      permissions: permissions.map(p => p.name),
      preferences: JSON.parse(user.preferences_json || '{}')
    }
  });
}));

app.post('/api/user/preferences', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const pool = await getSqlitePool();
  await updateUserPreferences(pool, req.user.id, JSON.stringify(req.body));
  res.json({ code: 0, message: 'Preferences updated' });
}));

app.get('/api/admin/pending-users', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const pool = await getSqlitePool();
  const users = await listPendingUsers(pool);
  res.json({ code: 0, data: users });
}));

app.post('/api/admin/approve-user', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const { userId } = req.body;
  const pool = await getSqlitePool();
  await approveUser(pool, userId);
  res.json({ code: 0, message: 'User approved' });
}));

// Auth: Token Exchange
app.post('/api/auth/token', asyncHandler(async (req, res) => {
  return aiGuard.exchangeToken(req, res);
}));

/**
 * 常时比较两段文本（长度不等直接 false），供 metrics 令牌校验使用。
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
function safeEqualText(left, right) {
  const leftBuf = Buffer.from(String(left ?? ''));
  const rightBuf = Buffer.from(String(right ?? ''));
  if (leftBuf.length !== rightBuf.length) return false;
  return timingSafeEqual(leftBuf, rightBuf);
}

/**
 * 从 Authorization 头提取 Bearer 令牌字面；缺头或不合法时返回空串。
 * @param {import('express').Request} req
 * @returns {string}
 */
function extractBearerToken(req) {
  const authHeader = req.headers?.authorization ?? req.headers?.Authorization ?? '';
  const match = /^Bearer\s+(\S+)\s*$/i.exec(String(authHeader));
  return match ? match[1] : '';
}

// Metrics: Prometheus Export（AI_METRICS_TOKEN 非空时须 Bearer 匹配，否则可匿名）
app.get('/api/metrics', asyncHandler(async (req, res) => {
  const expected = process.env.AI_METRICS_TOKEN;
  if (expected) {
    const provided = extractBearerToken(req);
    if (!safeEqualText(provided, expected)) {
      return res.status(401).json({ code: 401, message: 'Metrics token required' });
    }
  }
  res.set('Content-Type', 'text/plain');
  res.send(aiGuard.getMetrics());
}));

// MAF Dashboard & API
app.get('/maf-dashboard', asyncHandler(async (req, res) => {
  const projectRoot = path.resolve(__dirname, '../../');
  const targetPath = path.join(projectRoot, '.agents/maf/dashboard/index.html');

  console.log(`[MAF][PID:${process.pid}] Request: /maf-dashboard`);
  try {
    const content = await fs.readFile(targetPath, 'utf8');
    res.setHeader('Content-Type', 'text/html');
    res.send(content);
    console.log(`[MAF][PID:${process.pid}] Dashboard delivered successfully.`);
  } catch (err) {
    console.error(`[MAF][PID:${process.pid}] Error: ${err.message}`);
    res.status(500).send(`Dashboard Access Error: ${err.message} (Path: ${targetPath})`);
  }
}));

app.get('/api/maf/manifest', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const projectRoot = path.resolve(__dirname, '../../');
  const manifestPath = path.join(projectRoot, '.agents/maf/maf_manifest.json');

  console.log(`[MAF][PID:${process.pid}] Request: /api/maf/manifest`);
  try {
    const content = await fs.readFile(manifestPath, 'utf8');
    res.json(JSON.parse(content));
    console.log(`[MAF][PID:${process.pid}] Manifest delivered.`);
  } catch (err) {
    console.error(`[MAF][PID:${process.pid}] Error: ${err.message}`);
    res.status(404).json({ code: 404, message: `Manifest not found`, error: err.message });
  }
}));

// Admin: Audit Logs
app.get('/api/admin/audit-logs', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 20, 100);
  const offset = parseInt(req.query.offset) || 0;
  const clientId = req.query.clientId;
  const decision = req.query.decision;

  const pool = await getSqlitePool();
  const data = await pool.withConnection(async (db) => {
    let query = `SELECT * FROM ai_audit_logs WHERE 1=1`;
    const params = [];

    if (clientId) {
      query += ` AND client_id = ?`;
      params.push(clientId);
    }
    if (decision) {
      query += ` AND decision = ?`;
      params.push(decision);
    }

    const totalRow = await db.get(`SELECT COUNT(*) as count FROM (${query})`, params);

    query += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const logs = await db.all(query, params);
    return { logs, total: totalRow.count };
  });

  res.json({ code: 0, data });
}));

// MAF: Mission Tracking
app.get('/api/maf/missions', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const pool = await getSqlitePool();
  const audits = await listMissionAudits(pool);
  res.json({ code: 0, data: audits });
}));

app.post('/api/maf/missions/start', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const { missionId, goal } = req.body;
  if (!missionId) return res.status(400).json({ code: 400, message: 'missionId is required' });

  const pool = await getSqlitePool();
  await createMissionAudit(pool, { missionId, goal: goal || 'Untitled Mission' });
  res.json({ code: 0, message: 'Mission started' });
}));

app.post('/api/maf/missions/:id/rounds/user', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const pool = await getSqlitePool();
  await incrementUserChatRound(pool, id);
  res.json({ code: 0, message: 'User round recorded' });
}));

app.post('/api/maf/missions/:id/rounds/feedback', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const pool = await getSqlitePool();
  await incrementFeedbackRound(pool, id);
  res.json({ code: 0, message: 'Feedback round recorded' });
}));

app.post('/api/maf/missions/:id/complete', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const pool = await getSqlitePool();
  await finalizeMission(pool, id, 'completed');
  res.json({ code: 0, message: 'Mission completed' });
}));

// 路由：根据 ID 获取单个题目
app.get('/api/problems/:id', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    const pool = await getSqlitePool();
    if (pool) {
      const detail = await getProblemDetailById(pool, id);
      if (detail) return res.json({ code: 0, data: detail, message: 'success' });

      const problem = await getProblemById(pool, id);
      if (problem) return res.json({ code: 0, data: problem, message: 'success' });

      return res.status(404).json({ code: 404, message: 'Problem not found' });
    }
  } catch (error) {
    res.status(500).json({ code: 500, message: error.message });
  }
}));

// 路由：获取题目列表
app.get('/api/problems', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  try {
    const { keyword, category, company, level, freqRange, keyPoint, cursor, pageSize = 10 } = req.query;

    const pool = await getSqlitePool();
    if (pool) {
      // 上限取多少是业务权衡：数据量小可以 200/500；数据量大或查询重一般 50/100 更稳。你这个项目里数据来自 SQLite/NDJSON，限制在 100 是一个常见的安全默认值
      const size = Math.max(1, Math.min(100, Number(pageSize) || 10));

      const [{ list, nextCursor }, total] = await Promise.all([
        listProblems(pool, { categoryId: category, keyword, company, level, freqRange, keyPoint, limit: size, cursor }),
        countProblems(pool, { categoryId: category, keyword, company, level, freqRange, keyPoint }),
      ]);

      return res.json({
        code: 0,
        data: {
          list,
          total,
          pageSize: size,
          nextCursor,
        },
        message: 'success'
      });
    }
  } catch (error) {
    res.status(500).json({ code: 500, message: error.message });
  }
}));

app.get('/api/problem-companies', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  try {
    const { category } = req.query;
    const pool = await getSqlitePool();
    if (pool) {
      const list = await listProblemCompanies(pool, { categoryId: category });
      return res.json({
        code: 0,
        data: list,
        message: 'success'
      });
    }
  } catch (error) {
    res.status(500).json({ code: 500, message: error.message });
  }
}));

app.get('/api/problem-keypoints', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  try {
    const { category } = req.query;
    const pool = await getSqlitePool();
    if (pool) {
      const list = await listProblemKeyPoints(pool, { categoryId: category });
      return res.json({
        code: 0,
        data: list,
        message: 'success'
      });
    }
  } catch (error) {
    res.status(500).json({ code: 500, message: error.message });
  }
}));

// 路由：获取分类列表
app.get('/api/categories', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  try {
    const { keyword, cursor, pageSize = 10 } = req.query;

    // Support multi-group filtering with backward compatibility
    const groups = normalizeQueryArray(req.query, ['groupNames', 'groupNames[]', 'groupName']);

    const pool = await getSqlitePool();
    if (pool) {
      const size = Math.max(1, Math.min(100, Number(pageSize) || 10));

      const [{ list, nextCursor }, total] = await Promise.all([
        listCategories(pool, { keyword, groupNames: groups, limit: size, cursor }),
        countCategories(pool, { keyword, groupNames: groups }),
      ]);

      return res.json({
        code: 0,
        data: {
          list,
          total,
          pageSize: size,
          nextCursor,
        },
        message: 'success'
      });
    }
  } catch (error) {
    res.status(500).json({ code: 500, message: error.message });
  }
}));

app.get('/api/category-groups', authenticateToken, requirePermission('study'), asyncHandler(async (req, res) => {
  try {
    const pool = await getSqlitePool();
    if (pool) {
      const list = await listCategoryGroupNames(pool);
      return res.json({
        code: 0,
        data: list,
        message: 'success'
      });
    }
  } catch (error) {
    res.status(500).json({ code: 500, message: error.message });
  }
}));

const sendSSE = (res, payload) => {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
};

const sanitizeUserText = (value, maxLen) => {
  const text = typeof value === 'string' ? value : '';
  return text.replaceAll(String.fromCodePoint(0), '').slice(0, maxLen);
};

const isNonEmptyText = (value) => typeof value === 'string' && value.trim().length > 0;

const parseJsonSafe = (value, fallback = null) => {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const normalizeStringArray = (value) => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
};

const pickFirstNonEmptyArray = (...values) => {
  for (const value of values) {
    const arr = normalizeStringArray(value);
    if (arr.length > 0) return arr;
  }
  return [];
};

const normalizeQueryArray = (query, keys) => {
  for (const key of keys) {
    const value = query[key];
    if (Array.isArray(value)) return value.filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
      return value.includes(',')
        ? value.split(',').map(s => s.trim()).filter(Boolean)
        : [value.trim()];
    }
  }
  return [];
};
// C21/C22：关键字召回候选上限（打分后再截断到 maxSnippets），避免 SQL LIMIT 盲截断高分条。
const RAG_RECALL_LIMIT = 32;

// 构建 chat/generate 的轻量 RAG snippets：主键注入 + FTS（失败回退 LIKE）→ 本地规则 rerank → topK；指定 problemId 置顶。
const buildRagContext = async ({ message, categoryId, problemId }) => {
  const snippets = [];
  const pool = await getSqlitePool();
  const q = String(message || '').trim();

  if (pool) {
    if (categoryId) {
      const category = await pool.withConnection(db =>
        db.get(`SELECT id, name, group_name, group_desc, count FROM categories WHERE id = ?`, [categoryId])
      );
      if (category) {
        snippets.push({
          type: 'category',
          id: category.id,
          name: category.name,
          groupName: category.group_name,
          groupDesc: category.group_desc,
          count: category.count,
        });
      }
    }

    if (problemId) {
      const problem = await pool.withConnection(db =>
        db.get(`SELECT id, brief_name, key_points_json, category_id FROM problems WHERE id = ?`, [problemId])
      );
      if (problem) {
        snippets.push({
          type: 'problem',
          id: problem.id,
          brief_name: problem.brief_name,
          keyPoints: parseJsonSafe(problem.key_points_json, []),
          category: problem.category_id,
        });
      }
    }

    // 无/有 problemId 均可在 query≥2 时关键字召回其它候选；短 query 不走 FTS/LIKE。
    if (q.length >= 2) {
      const qLower = q.toLowerCase();
      const keywordLike = `%${qLower}%`;

      const catSql = `
          SELECT id, name, group_name, group_desc, count
          FROM categories
          WHERE lower(name) LIKE ? OR lower(group_name) LIKE ? OR lower(group_desc) LIKE ?
          LIMIT ?
        `;
      const catParams = [keywordLike, keywordLike, keywordLike, RAG_RECALL_LIMIT];
      noteRagSql(catSql, catParams);
      const matchedCategories = await pool.withConnection(db =>
        db.all(catSql, catParams)
      );

      for (const c of matchedCategories) {
        if (!snippets.some(s => s.type === 'category' && s.id === c.id)) {
          snippets.push({
            type: 'category',
            id: c.id,
            name: c.name,
            groupName: c.group_name,
            groupDesc: c.group_desc,
            count: c.count,
          });
        }
      }

      // C22：problems 优先 FTS MATCH；失败则回退 LIKE（不可关闭）。
      let matchedProblems;
      try {
        matchedProblems = await searchProblemsFts(pool, q, RAG_RECALL_LIMIT);
      } catch {
        matchedProblems = await searchProblemsLike(pool, qLower, RAG_RECALL_LIMIT);
      }

      for (const p of matchedProblems) {
        if (!snippets.some(s => s.type === 'problem' && s.id === p.id)) {
          snippets.push({
            type: 'problem',
            id: p.id,
            brief_name: p.brief_name,
            keyPoints: parseJsonSafe(p.key_points_json, []),
            category: p.category_id,
          });
        }
      }
    }

    // S26：统一汇总后本地规则 rerank + 写死 topK；SSE/prompt 不暴露 score。
    return rerankRagSnippets(snippets, { query: q, categoryId, problemId });
  }

  return snippets.slice(0, RAG_TOP_K);
};

/**
 * S337：判定上游 usage 是否具备 finalize 可回写的 prompt/completion 双字段。
 * @param {unknown} usage
 * @returns {boolean}
 */
function generateUsageHasDualFields(usage) {
  if (!usage || typeof usage !== 'object') return false;
  const promptRaw = Number(usage.prompt_tokens);
  const completionRaw = Number(usage.completion_tokens);
  return Number.isFinite(promptRaw) && promptRaw >= 0
    && Number.isFinite(completionRaw) && completionRaw >= 0;
}

/**
 * S337：两次上游都带 usage 双字段时相加；任一次缺失返回 undefined，由 finalize 走估算。
 * @param {unknown} firstUsage
 * @param {unknown} secondUsage
 * @returns {{ prompt_tokens: number, completion_tokens: number } | undefined}
 */
function sumGenerateUsage(firstUsage, secondUsage) {
  if (!generateUsageHasDualFields(firstUsage) || !generateUsageHasDualFields(secondUsage)) {
    return undefined;
  }
  return {
    prompt_tokens: Math.ceil(Number(firstUsage.prompt_tokens)) + Math.ceil(Number(secondUsage.prompt_tokens)),
    completion_tokens: Math.ceil(Number(firstUsage.completion_tokens)) + Math.ceil(Number(secondUsage.completion_tokens)),
  };
}

/**
 * S337：解析再试路径传给 finalize 的用量。
 * 两次都返回且都有 usage → 之和；任一次缺 usage → 估算（prompt 按已返回次数计，completion 计入已返回正文）。
 * 仅第一次返回（第二次熔断/异常）→ 按第一次用量结算。
 * @param {{
 *   firstUsage: unknown,
 *   firstRaw: string,
 *   secondUsage?: unknown,
 *   secondRaw?: string,
 *   secondReturned: boolean,
 *   promptTokens: number | undefined,
 * }} input
 * @returns {{ usage: unknown, promptTokens: number | undefined, completionText?: string }}
 */
function settleParseRetryUsage({
  firstUsage,
  firstRaw,
  secondUsage,
  secondRaw = '',
  secondReturned,
  promptTokens,
}) {
  if (!secondReturned) {
    if (generateUsageHasDualFields(firstUsage)) {
      return { usage: firstUsage, promptTokens };
    }
    return {
      usage: undefined,
      promptTokens,
      completionText: String(firstRaw ?? ''),
    };
  }
  const summed = sumGenerateUsage(firstUsage, secondUsage);
  if (summed) {
    return { usage: summed, promptTokens };
  }
  const once = Number.isFinite(Number(promptTokens)) ? Number(promptTokens) : 0;
  return {
    usage: undefined,
    promptTokens: once * 2,
    completionText: `${String(firstRaw ?? '')}${String(secondRaw ?? '')}`,
  };
}

app.post('/api/problems/:id/answer/generate', authenticateToken, requirePermission('study'), aiGuard.middleware, asyncHandler(async (req, res) => {
  const guardContext = req.aiGuard;
  let finalized = false;
  let upstreamReached = false;
  let promptTokens;
  // S337：再试路径上第一次已返回的正文/usage，供第二次熔断或外层异常按实结算。
  const parseRetryLedger = {
    firstSettled: false,
    firstRaw: '',
    firstUsage: undefined,
  };
  const finalizeGuard = async (payload) => {
    if (!guardContext || finalized) return;
    finalized = true;
    await guardContext.finalize(payload);
  };

  try {
    const { id } = req.params;
    const force = req.body?.force === true || String(req.body?.force).toLowerCase() === 'true';
    const pool = await getSqlitePool();

    if (!pool) {
      await finalizeGuard({ status: 'error', reason: 'sqlite_required', upstreamReached: false });
      return res.status(400).json({ code: 400, message: 'SQLite mode is required' });
    }

    const detail = await getProblemDetailById(pool, id);
    const problem = await getProblemById(pool, id);
    if (!problem) {
      await finalizeGuard({ status: 'error', reason: 'problem_not_found', upstreamReached: false });
      return res.status(404).json({ code: 404, message: 'Problem not found' });
    }

    const rawRow = await getProblemRawById(pool, id);
    const raw = parseJsonSafe(rawRow?.raw_json, {});
    const years = Array.isArray(raw?.years) ? raw.years : undefined;
    const companies = pickFirstNonEmptyArray(
      detail?.companies,
      problem?.companies,
      raw?.companies,
      raw?.corps,
    );

    if (!force && isNonEmptyText(detail?.answer)) {
      await upsertProblemAnswerById(pool, {
        id,
        categoryId: problem?.categoryId,
        name: detail?.name || problem?.briefName,
        answer: detail?.answer,
        keyPoints: problem?.keyPoints,
        companies,
        years,
      });

      // 业务缓存命中未触达上游：沿用 A4 upstreamReached 判据，不计配额、全额回补预扣
      await finalizeGuard({
        status: 'ok',
        reason: 'cached_answer',
        completionText: detail.answer,
        upstreamStatus: null,
        upstreamReached: false,
      });

      // S10：库内已是 C41 三字段 JSON 时，响应顶层与未缓存成功路径对齐带回三字段
      const cachedData = {
        id: Number(id),
        answer: detail.answer,
        cached: true,
      };
      const parsedCached = parseGeneratedAnswerJson(detail.answer);
      if (parsedCached.ok) {
        cachedData.summary = parsedCached.value.summary;
        cachedData.keyPoints = parsedCached.value.keyPoints;
        cachedData.nextStep = parsedCached.value.nextStep;
      }

      return res.json({
        code: 0,
        data: cachedData,
        message: 'success',
      });
    }

    const title = (typeof detail?.name === 'string' && detail.name.trim())
      || (typeof problem?.briefName === 'string' && problem.briefName.trim())
      || `题目 #${id}`;

    // S27：精确 cached_answer 未命中后，才考虑非个性化近似缓存（默认关闭）
    const approxEnabled = isApproxCacheEnabled();
    const personalized = hasPersonalizedGenerateInput(req.body);
    const approxStructuredInput = { title, schema: APPROX_CACHE_SCHEMA };
    const approxModelId = resolveApproxGenerationModelId();
    const approxPromptVersion = APPROX_CACHE_PROMPT_VERSION;
    const noteApproxInvalidate = (cause) => noteApproxCacheInvalidation(
      { cause, problemId: id },
      guardContext?.noteAudit
        ? (payload) => guardContext.noteAudit(payload)
        : undefined,
    );

    if (approxEnabled) {
      // force:true → 明确跳过近似查找（零次读存储），再走生成；见 UT-APPROX-CACHE-06
      if (!force) {
        if (personalized) {
          const candidate = peekApproxCacheCandidate({
            problemId: id,
            structuredInput: approxStructuredInput,
          });
          if (candidate) {
            await noteApproxInvalidate('personalized');
          }
        } else {
          const approxHit = lookupApproxCache({
            problemId: id,
            structuredInput: approxStructuredInput,
            modelId: approxModelId,
            promptVersion: approxPromptVersion,
          });
          if (approxHit.hit && approxHit.entry) {
            const entry = approxHit.entry;
            await finalizeGuard({
              status: 'ok',
              reason: 'approx_cached_answer',
              completionText: entry.answer,
              upstreamStatus: null,
              upstreamReached: false,
            });
            const approxData = {
              id: Number(id),
              answer: entry.answer,
              cached: true,
              approxCached: true,
            };
            if (entry.summary != null) approxData.summary = entry.summary;
            if (entry.keyPoints != null) approxData.keyPoints = entry.keyPoints;
            if (entry.nextStep != null) approxData.nextStep = entry.nextStep;
            const parsedApprox = parseGeneratedAnswerJson(entry.answer);
            if (parsedApprox.ok) {
              approxData.summary = parsedApprox.value.summary;
              approxData.keyPoints = parsedApprox.value.keyPoints;
              approxData.nextStep = parsedApprox.value.nextStep;
            }
            return res.json({
              code: 0,
              data: approxData,
              message: 'success',
            });
          }
          if (approxHit.invalidateReason && approxHit.candidate) {
            await noteApproxInvalidate(approxHit.invalidateReason);
          }
        }
      }
    }

    if (isDemoMode()) {
      const demoParsed = buildDemoGeneratedAnswer({
        title,
        keyPoints: problem?.keyPoints,
      });
      const answerJson = serializeStructuredAnswer(demoParsed);
      await upsertProblemAnswerById(pool, {
        id,
        categoryId: problem?.categoryId,
        name: detail?.name || problem?.briefName,
        answer: answerJson,
        keyPoints: problem?.keyPoints,
        companies,
        years,
      });
      await finalizeGuard({
        status: 'ok',
        reason: 'demo_mock_answer',
        completionText: answerJson,
        upstreamStatus: null,
        upstreamReached: false,
        promptTokens: 0,
      });
      return res.json({
        code: 0,
        data: {
          id: Number(id),
          summary: demoParsed.summary,
          keyPoints: demoParsed.keyPoints,
          nextStep: demoParsed.nextStep,
          answer: answerJson,
          cached: false,
          demoMode: true,
        },
        message: 'success',
      });
    }

    const model = getLlmModel(guardContext, 'generation');
    if (!model) {
      await finalizeGuard({ status: 'error', reason: 'missing_api_key', upstreamReached: false });
      return res.status(400).json({ code: 400, message: 'OPENAI_API_KEY is required' });
    }

    const snippets = await buildRagContext({
      message: `请回答这道面试题：${title}`,
      categoryId: problem?.categoryId,
      problemId: id,
    });

    // C41：要求模型输出 JSON 三字段；校验失败 502 且不入库（前端渲染属 C42）
    const systemPrompt = GENERATE_ANSWER_SYSTEM_PROMPT;

    const promptMessages = buildPromptMessages({
      systemPrompt,
      questionLabel: '题目：',
      question: title,
      contextLabel: '上下文（可参考）：',
      snippets,
      budget: promptBudget,
    });
    promptTokens = promptMessages.promptTokens;
    if (promptMessages.budgetError === PROMPT_BUDGET_ERROR_RESERVED) {
      await finalizeGuard({
        status: 'error',
        reason: 'prompt_budget_reserved_exceeds_max',
        upstreamReached: false,
        promptTokens,
      });
      return res.status(500).json({
        code: 500,
        message: 'Prompt budget maxChars is smaller than system and question reserved length',
      });
    }

    // D12：熔断判定在触达上游之前；open 时零次 invoke（含备用）、upstreamReached 仍为 false
    // D11：仅同步 generate 对 429/5xx 有限重试；整轮耗尽计 1 次熔断失败
    // D21：主 URL 在拿到成功 content 前失败且已配置备用 → 换备用 baseURL 再跑一轮（与 D11 正交）
    // S25：有正文但 parseGeneratedAnswerJson 失败时，同请求再 invoke 至多 1 次（与 D11 正交）
    const llmDefaults = getLlmDefaults();
    const upstreamMessages = [
      new SystemMessage(promptMessages.system),
      new HumanMessage(promptMessages.context),
      new HumanMessage(promptMessages.user),
    ];

    // 单次上游整轮：熔断 →（可选 failover）→ D11 invokeWithRetry；S25 再试复用同一 messages。
    const invokeGenerateUpstream = () => runWithUpstreamCircuit(() => {
      upstreamReached = true;
      return invokeWithBaseUrlFailover(async (baseURL) => {
        const upstreamModel = createLlmModelForBaseUrl(baseURL, guardContext, llmDefaults, 'generation') || model;
        return invokeWithRetry(() => upstreamModel.invoke(upstreamMessages));
      });
    });

    // 从 LangChain / OpenAI 兼容响应取出可解析正文。
    const extractAnswerRaw = (response) => {
      if (typeof response?.content === 'string') return response.content;
      if (Array.isArray(response?.content)) {
        return response.content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
      }
      return String(response?.content ?? '');
    };

    // 处理熔断 open：交由调用方 finalize（首次未触达 / 再试已触达口径不同）；其它错误上抛由外层 catch。
    const awaitGenerateInvoke = async () => {
      try {
        return await invokeGenerateUpstream();
      } catch (error) {
        if (isCircuitOpenError(error)) {
          return { circuitOpen: true, error };
        }
        throw error;
      }
    };

    let invokeResult = await awaitGenerateInvoke();
    if (invokeResult?.circuitOpen) {
      await finalizeGuard({
        status: 'error',
        reason: 'circuit_open',
        upstreamReached: false,
        promptTokens,
      });
      return res.status(503).json({
        code: 503,
        message: invokeResult.error.message || 'Upstream circuit is open',
        reason: 'circuit_open',
      });
    }
    let response = invokeResult;
    // C51：从 invoke 响应提取上游 usage（顶层 / response_metadata / usage_metadata）
    let upstreamUsage = extractUpstreamUsage(response);
    let answerRaw = extractAnswerRaw(response);
    let parsed = parseGeneratedAnswerJson(answerRaw);
    let parseRetryBill = null;

    // S25：首次有正文但结构化解析失败 → 同请求再试上游 1 次（不占用/扩大 D11 429/5xx 预算）
    if (!parsed.ok) {
      parseRetryLedger.firstSettled = true;
      parseRetryLedger.firstRaw = answerRaw;
      parseRetryLedger.firstUsage = upstreamUsage;
      invokeResult = await awaitGenerateInvoke();
      if (invokeResult?.circuitOpen) {
        // S337：第一次已触达上游，第二次熔断不得全额回补，按第一次用量结算。
        const retryBill = settleParseRetryUsage({
          firstUsage: parseRetryLedger.firstUsage,
          firstRaw: parseRetryLedger.firstRaw,
          secondReturned: false,
          promptTokens,
        });
        await finalizeGuard({
          status: 'error',
          reason: 'circuit_open',
          upstreamReached: true,
          usage: retryBill.usage,
          promptTokens: retryBill.promptTokens,
          ...(retryBill.completionText != null ? { completionText: retryBill.completionText } : {}),
        });
        return res.status(503).json({
          code: 503,
          message: invokeResult.error.message || 'Upstream circuit is open',
          reason: 'circuit_open',
        });
      }
      response = invokeResult;
      upstreamUsage = extractUpstreamUsage(response);
      answerRaw = extractAnswerRaw(response);
      parsed = parseGeneratedAnswerJson(answerRaw);
      parseRetryBill = settleParseRetryUsage({
        firstUsage: parseRetryLedger.firstUsage,
        firstRaw: parseRetryLedger.firstRaw,
        secondUsage: upstreamUsage,
        secondRaw: answerRaw,
        secondReturned: true,
        promptTokens,
      });
    }

    if (!parsed.ok) {
      await finalizeGuard({
        status: 'error',
        reason: 'invalid_structured_answer',
        promptTokens: parseRetryBill ? parseRetryBill.promptTokens : promptTokens,
        upstreamReached: true,
        usage: parseRetryBill ? parseRetryBill.usage : upstreamUsage,
        ...(parseRetryBill?.completionText != null ? { completionText: parseRetryBill.completionText } : {}),
      });
      return res.status(502).json({
        code: 502,
        message: 'Invalid structured answer from AI model',
      });
    }

    const answerJson = serializeStructuredAnswer(parsed.value);

    await upsertProblemAnswerById(pool, {
      id,
      categoryId: problem?.categoryId,
      name: detail?.name || problem?.briefName,
      answer: answerJson,
      keyPoints: problem?.keyPoints,
      companies,
      years,
    });

    // S27：非个性化成功生成后写入近似缓存（个性化答案不得污染共享键）
    if (approxEnabled && !personalized) {
      putApproxCacheEntry({
        problemId: id,
        structuredInput: approxStructuredInput,
        modelId: approxModelId,
        promptVersion: approxPromptVersion,
        answer: answerJson,
        summary: parsed.value.summary,
        keyPoints: parsed.value.keyPoints,
        nextStep: parsed.value.nextStep,
      });
    }

    await finalizeGuard({
      status: 'ok',
      reason: 'generated_answer',
      completionText: parseRetryBill?.completionText ?? answerJson,
      upstreamStatus: 200,
      promptTokens: parseRetryBill ? parseRetryBill.promptTokens : promptTokens,
      usage: parseRetryBill ? parseRetryBill.usage : upstreamUsage,
    });

    return res.json({
      code: 0,
      data: {
        id: Number(id),
        summary: parsed.value.summary,
        keyPoints: parsed.value.keyPoints,
        nextStep: parsed.value.nextStep,
        answer: answerJson,
        cached: false,
      },
      message: 'success',
    });
  } catch (error) {
    // S337：再试阶段第二次抛错时计入第一次已发生的上游用量，不得当未触达处理。
    if (parseRetryLedger.firstSettled) {
      const retryBill = settleParseRetryUsage({
        firstUsage: parseRetryLedger.firstUsage,
        firstRaw: parseRetryLedger.firstRaw,
        secondReturned: false,
        promptTokens,
      });
      await finalizeGuard({
        status: 'error',
        reason: 'server_error',
        upstreamReached: true,
        usage: retryBill.usage,
        promptTokens: retryBill.promptTokens,
        ...(retryBill.completionText != null ? { completionText: retryBill.completionText } : {}),
      });
    } else {
      await finalizeGuard({ status: 'error', reason: 'server_error', upstreamReached, promptTokens });
    }
    // S338：5xx 不回传内部异常原文；原文只进服务端日志。
    const requestId = res.getHeader('X-Request-Id') || '-';
    console.error(`[${requestId}]`, error);
    return res.status(500).json({ code: 500, message: 'AI service temporarily unavailable' });
  }
}));

app.post('/api/chat', authenticateToken, requirePermission('chat_ai'), aiGuard.middleware, asyncHandler(async (req, res) => {
  const guardContext = req.aiGuard;
  let finalized = false;
  let upstreamReached = false;
  let completionText = '';
  let promptTokens;
  const finalizeGuard = async (payload) => {
    if (!guardContext || finalized) return;
    finalized = true;
    await guardContext.finalize(payload);
  };

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  const demoMode = isDemoMode();
  const model = demoMode ? null : getLlmModel(guardContext, 'chat');
  if (!demoMode && !model) {
    sendSSE(res, { type: 'error', message: 'OPENAI_API_KEY is required' });
    await finalizeGuard({ status: 'error', reason: 'missing_api_key', upstreamReached: false });
    return res.end();
  }

  const message = sanitizeUserText(req.body?.message, aiGuard.config.maxInputChars);
  const categoryId = req.body?.context?.categoryId;
  const problemId = req.body?.context?.problemId;

  if (!message.trim()) {
    sendSSE(res, { type: 'error', message: 'Empty message' });
    await finalizeGuard({ status: 'error', reason: 'empty_message', upstreamReached: false });
    return res.end();
  }

  const abortController = new AbortController();
  // S336：断开判定挂响应 close。路由前有异步 middleware，进入 handler 时请求侧 close
  // 已触发过，req.on('close') 之后不会再收到断开通知；正常 done 后 res.end() 引起的
  // close 由 !res.writableEnded 排除，不得误触发 abort。
  res.once('close', () => {
    if (!res.writableEnded) abortController.abort();
  });

  try {
    const snippets = await buildRagContext({ message, categoryId, problemId });
    sendSSE(res, { type: 'context', snippets });

    if (demoMode) {
      completionText = await streamDemoChatSse({
        res,
        sendSSE,
        message,
        snippets,
        signal: abortController.signal,
      });
      await finalizeGuard({
        status: 'ok',
        reason: 'demo_stream_done',
        completionText,
        promptTokens: 0,
        upstreamReached: false,
      });
      if (!res.writableEnded) {
        sendSSE(res, { type: 'done' });
        return res.end();
      }
      return;
    }

    // B22：助教不再强制「仅 body 内 HTML」；前端 Markdown 渲染见 S6，其间仍可纯文本插值。
    const systemPrompt =
      '你是“面试题库”站内资深技术面试官 AI 小助手。\n'
      + '要求：\n'
      + '1) 先给简短结论，再给分点说明，最后给出可操作的下一步建议；\n'
      + '2) 内容准确、可落地，避免空话；\n'
      + '3) 使用清晰的分点列表组织回答，可用 Markdown 排版。';

    // C31：归一化客户端 messages[]（尾窗 N=6、按条截断）；无/空数组时 history=[]，上游仍为 B1 三槽。
    const history = normalizeChatHistory(req.body?.messages, {
      maxInputChars: aiGuard.config.maxInputChars,
    });
    const promptMessages = buildPromptMessages({
      systemPrompt,
      questionLabel: '用户问题：',
      question: message,
      contextLabel: '相关背景知识片段（可参考）：',
      instruction: '请结合背景知识，以资深面试官的角度回答用户的问题。',
      snippets,
      budget: promptBudget,
      history,
    });
    promptTokens = promptMessages.promptTokens;
    if (promptMessages.budgetError === PROMPT_BUDGET_ERROR_RESERVED) {
      sendSSE(res, { type: 'error', message: 'Prompt budget maxChars is smaller than system and question reserved length' });
      await finalizeGuard({
        status: 'error',
        reason: 'prompt_budget_reserved_exceeds_max',
        upstreamReached: false,
        promptTokens,
      });
      return res.end();
    }

    // D12：chat 流式亦经进程内熔断；open 时零次 stream（含备用）
    const circuit = getUpstreamCircuit();
    try {
      circuit.assertClosed();
    } catch (error) {
      if (isCircuitOpenError(error)) {
        sendSSE(res, { type: 'error', message: error.message || 'Upstream circuit is open', reason: 'circuit_open' });
        await finalizeGuard({
          status: 'error',
          reason: 'circuit_open',
          upstreamReached: false,
          promptTokens,
        });
        return res.end();
      }
      throw error;
    }

    upstreamReached = true;
    const llmDefaults = getLlmDefaults();
    const sseIdleTimeoutMs = guardContext?.sseIdleTimeoutMs || aiGuard.config.sseIdleTimeoutMs || 20000;
    // B1：system → context(RAG) → 历史（若有）→ 当前 user；伪造 system role 已在归一化阶段丢弃。
    const upstreamMessages = [
      new SystemMessage(promptMessages.system),
      new HumanMessage(promptMessages.context),
      ...promptMessages.history.map((item) => (
        item.role === 'assistant'
          ? new AIMessage(item.content)
          : new HumanMessage(item.content)
      )),
      new HumanMessage(promptMessages.user),
    ];

    // D21：仅在尚未写出任何 SSE delta 时允许切备用；已推 delta 后失败走 error，禁止伪装续传
    let firstDeltaSent = false;
    let upstreamUsage;
    await streamWithBaseUrlFailover(async (baseURL) => {
      const upstreamModel = createLlmModelForBaseUrl(baseURL, guardContext, llmDefaults, 'chat') || model;
      const stream = await upstreamModel.stream(upstreamMessages, {
        signal: abortController.signal,
      });

      const reader = typeof stream?.getReader === 'function'
        ? stream.getReader()
        : (stream?.[Symbol.asyncIterator] ? stream[Symbol.asyncIterator]() : stream);

      try {
        while (true) {
          const { done, value } = await readStreamChunkWithTimeout(reader, sseIdleTimeoutMs);
          if (done) break;
          const chunk = value;
          const chunkUsage = extractUpstreamUsage(chunk);
          if (chunkUsage) upstreamUsage = chunkUsage;
          const delta = chunk?.content;
          if (delta) {
            firstDeltaSent = true;
            completionText += delta;
            sendSSE(res, { type: 'delta', text: delta });
          }
        }
      } finally {
        if (typeof reader?.releaseLock === 'function') {
          try { reader.releaseLock(); } catch { /* releaseLock 失败可忽略 */ }
        }
      }
    }, {
      getHasSentDelta: () => firstDeltaSent,
    });

    getUpstreamCircuit().recordSuccess();
    await finalizeGuard({
      status: 'ok',
      reason: 'stream_done',
      completionText,
      promptTokens,
      usage: upstreamUsage,
    });
    sendSSE(res, { type: 'done' });
    return res.end();
  } catch (error) {
    const isAborted = abortController.signal.aborted;
    if (upstreamReached && !isCircuitOpenError(error)) {
      getUpstreamCircuit().recordFailure();
    }
    const failure = classifyChatStreamFailure(error, { aborted: isAborted });
    await finalizeGuard({
      status: 'error',
      reason: failure.reason,
      upstreamStatus: failure.upstreamStatus,
      completionText,
      upstreamReached,
      promptTokens,
    });
    // S338：空闲超时保持既有文案，其余 5xx/SSE 错误用固定文案，不回传异常原文。
    const requestId = res.getHeader('X-Request-Id') || '-';
    console.error(`[${requestId}]`, error);
    const errorMsg = failure.reason === 'sse_idle_timeout'
      ? 'Stream idle timeout'
      : 'AI service temporarily unavailable';
    // S336：客户端已断开（socket destroyed）时不得再向已关闭的响应写 SSE。
    if (!res.writableEnded && !res.destroyed) {
      sendSSE(res, { type: 'error', message: errorMsg });
      return res.end();
    }
  }
}));

// 全局错误兜底（放在所有路由之后）
app.use((error, req, res, next) => {
  const requestId = res.getHeader('X-Request-Id') || '-';
  console.error(`[${requestId}]`, error);

  if (res.headersSent) return next(error);

  const status = Number(error?.status || error?.statusCode) || 500;
  // S338：≥500 统一 Internal Server Error；<500 保持现有 message 行为。
  const message = status >= 500
    ? 'Internal Server Error'
    : (error?.message || 'Internal Server Error');
  return res.status(status).json({
    code: status,
    message,
  });
});

export {
  app,
  aiGuard,
  buildPromptMessages,
  promptBudget,
  buildRagContext,
  scoreRagSnippets,
  rerankRagSnippets,
  RAG_TOP_K,
  rebuildProblemsFts,
  PROBLEMS_FTS_TABLE,
  normalizeChatHistory,
  CHAT_HISTORY_WINDOW,
};

// 启动服务（单测通过 BAGUJING_SKIP_LISTEN=1 跳过 listen，便于离线挂载 /api/chat）
if (process.env.BAGUJING_SKIP_LISTEN !== '1') {
  // S339：listen 前校验密钥；生产不合格则退出。SKIP_LISTEN 导入不走本分支。
  if (enforceBootSecrets()) {
    app.listen(PORT, async () => {
      console.log(`[BOOT][PID:${process.pid}] Express server running at http://localhost:${PORT}`);
      try {
        await getSqlitePool();
        console.log(`[BOOT][PID:${process.pid}] Database pool initialized successfully.`);
        // 通知 PM2 服务已就绪，从而完成 zero-downtime 启动
        if (process.send) {
          process.send('ready');
        }
      } catch (err) {
        console.error(`[BOOT][PID:${process.pid}] Failed to initialize database pool:`, err.message);
      }
    });
  }
}
