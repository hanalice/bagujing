/**
 * @file seed-smoke-db.mjs
 * @description 真实冒烟用的临时 SQLite 种子：建表（与后端 init*Schema 同源）并灌入固定题库、
 *              一个可登录的管理员账号（具备 study + chat_ai）与 ai_clients 限额行。
 *              每次运行都在临时文件上重建，不触碰 backend/db 下的开发库。
 */
import { randomBytes } from 'node:crypto';
import { createSqlitePool } from '../../backend/src/db/sqlite-pool.js';
import { initCategorySchema, upsertCategory } from '../../backend/src/db/category-repo.js';
import { initProblemSchema, upsertProblem } from '../../backend/src/db/problem-repo.js';
import { initProblemDetailSchema, upsertProblemDetail } from '../../backend/src/db/problem-detail-repo.js';
import { initMafSchema } from '../../backend/src/db/maf-repo.js';
import { initUserSchema } from '../../backend/src/db/user-repo.js';
import { hashPassword } from '../../backend/src/auth-password.js';

/**
 * 冒烟账号：smoke（fixture 角色 learner：study + chat_ai）只跑助教正向流程；student（生产普通用户形态 role 2：仅 study）跑主流程与越权用例。
 * 本夹具不改变生产权限。
 */
export const SMOKE_USERNAME = 'smoke';
/** 夹具角色 id/名称：与生产 admin(1)/user(2) 区分，权限只在临时库内生效。 */
export const SMOKE_ROLE_ID = 3;
export const SMOKE_ROLE_NAME = 'learner';
/** 生产普通用户形态：role 2（user），仅 study，无 chat_ai；用于主流程与越权用例。 */
export const SMOKE_STUDENT_USERNAME = 'student';
export const SMOKE_STUDENT_ROLE_ID = 2;

/** 与前端构建时 VITE_AI_CLIENT_ID 及后端 AI_CLIENT_CREDENTIALS 对齐（client secret 见 createSmokeCredentials）。 */
export const SMOKE_CLIENT_ID = 'web';

/**
 * 生成本次运行的口令与密钥：每次随机，不写入仓库（仓库扫描会拦截硬编码的 PASSWORD/SECRET/API_KEY）。
 * 可用同名环境变量覆盖，便于复现单次失败。
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @returns {{ password: string, clientSecret: string, jwtSecret: string, llmApiKey: string }}
 */
export function createSmokeCredentials(env = process.env) {
  const random = () => randomBytes(24).toString('hex');
  return {
    password: env.SMOKE_PASSWORD || random(),
    clientSecret: env.SMOKE_CLIENT_SECRET || random(),
    jwtSecret: env.SMOKE_JWT_SECRET || random(),
    llmApiKey: env.SMOKE_LLM_API_KEY || random(),
  };
}

/** 题目 id=1 带结构化三字段答案，供 SMOKE-04 断言参考答案面板。 */
export const SMOKE_PROBLEM_ID = 1;
export const SMOKE_PROBLEM_NAME = 'Redis 持久化';
export const SMOKE_ANSWER_SUMMARY = '冒烟结论';
export const SMOKE_ANSWER_KEYPOINT = '冒烟要点';
export const SMOKE_ANSWER_NEXT = '冒烟下一步';

const CATEGORIES = [
  { id: 20, name: 'Redis', groupName: '中间件', groupDesc: '缓存与持久化', count: 2 },
  { id: 21, name: 'MySQL', groupName: '中间件', groupDesc: '关系型数据库', count: 0 },
];

const PROBLEMS = [
  { id: 1, groupId: 20, type: 1, brief_name: SMOKE_PROBLEM_NAME, count: 1, level: 2, freq: 0.1, keyPoints: ['持久化'], companies: ['美团'] },
  { id: 2, groupId: 20, type: 1, brief_name: 'Redis 集群', count: 1, level: 1, freq: 0.02, keyPoints: ['集群'], companies: ['字节'] },
];

/**
 * 在指定路径建库并灌入种子（幂等：调用前应先删除旧文件）。
 * @param {string} dbPath 临时 SQLite 文件绝对路径
 * @param {{ password: string }} credentials 冒烟账号口令（与 Playwright 登录使用的是同一个值）
 */
export async function seedSmokeDb(dbPath, credentials) {
  const pool = createSqlitePool({ filename: dbPath, max: 2 });
  try {
    await initCategorySchema(pool);
    await initProblemSchema(pool);
    await initProblemDetailSchema(pool);
    await initMafSchema(pool);
    await initUserSchema(pool);

    for (const category of CATEGORIES) await upsertCategory(pool, category);
    for (const problem of PROBLEMS) await upsertProblem(pool, problem);

    const structuredAnswer = JSON.stringify({
      summary: SMOKE_ANSWER_SUMMARY,
      keyPoints: [SMOKE_ANSWER_KEYPOINT],
      nextStep: SMOKE_ANSWER_NEXT,
    });
    await upsertProblemDetail(pool, {
      id: SMOKE_PROBLEM_ID,
      group_id: 20,
      name: SMOKE_PROBLEM_NAME,
      answer: structuredAnswer,
    });

    const passwordHash = await hashPassword(credentials.password);
    await pool.withConnection(async (db) => {
      // 后端不会自动建 ai_clients，网关按 client 日限额读取，这里补齐一行。
      await db.exec(`
        CREATE TABLE IF NOT EXISTS ai_clients (
          client_id TEXT PRIMARY KEY,
          client_name TEXT,
          daily_token_limit INTEGER,
          daily_request_limit INTEGER
        );
      `);
      await db.run(
        `INSERT OR REPLACE INTO ai_clients (client_id, client_name, daily_token_limit, daily_request_limit)
         VALUES (?, 'real smoke client', 1000000, 10000)`,
        [SMOKE_CLIENT_ID],
      );
      // 夹具角色：study + chat_ai（权限行由 initUserSchema 已写入 permissions 表）。
      await db.run(
        'INSERT OR REPLACE INTO roles (id, name) VALUES (?, ?)',
        [SMOKE_ROLE_ID, SMOKE_ROLE_NAME],
      );
      await db.run(
        'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, 1), (?, 2)',
        [SMOKE_ROLE_ID, SMOKE_ROLE_ID],
      );
      await db.run(
        `INSERT OR REPLACE INTO users (id, username, password_hash, role_id, status, preferences_json)
         VALUES (1, ?, ?, ?, 'active', '{}')`,
        [SMOKE_USERNAME, passwordHash, SMOKE_ROLE_ID],
      );
      await db.run(
        `INSERT OR REPLACE INTO users (id, username, password_hash, role_id, status, preferences_json)
         VALUES (2, ?, ?, ?, 'active', '{}')`,
        [SMOKE_STUDENT_USERNAME, passwordHash, SMOKE_STUDENT_ROLE_ID],
      );
    });
  } finally {
    await pool.closeAll();
  }
}
