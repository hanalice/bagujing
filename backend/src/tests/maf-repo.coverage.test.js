/**
 * E152：db/maf-repo.js 覆盖补强。
 * 用例 ID 对齐 docs/test_cases.md §2.63（UT-BE-COV-14、15）。
 * 每个用例使用 os.tmpdir() 下独立 SQLite 文件，用后关闭并删除（含 -wal/-shm）。
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlitePool } from '../db/sqlite-pool.js';
import {
  createMissionAudit,
  ensureAiAuditColumns,
  finalizeMission,
  getMissionAudit,
  incrementFeedbackRound,
  incrementUserChatRound,
  initMafSchema,
  listMissionAudits,
  updateMissionTokens,
} from '../db/maf-repo.js';

const cleanups = [];

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

/** 建立隔离 SQLite 池并登记清理（closeAll + 删除整个临时目录，含 -wal/-shm）。 */
function makeTmpPool() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bagujing-maf-cov-'));
  const pool = createSqlitePool({ filename: path.join(dir, 'test.db'), max: 2 });
  cleanups.push(async () => {
    await pool.closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return pool;
}

describe('E152: maf-repo 覆盖', () => {
  it('UT-BE-COV-14: 任务审计：创建 / 轮次 / token / 完结 / 列表', async () => {
    const pool = makeTmpPool();
    await initMafSchema(pool);

    const id1 = await createMissionAudit(pool, { missionId: 'm1', goal: 'g1' });
    assert.equal(typeof id1, 'number');
    const id1Again = await createMissionAudit(pool, { missionId: 'm1', goal: 'g2' });
    assert.equal(id1Again, id1);

    await updateMissionTokens(pool, 'm1', 30);
    await updateMissionTokens(pool, 'm1', 30);
    await incrementUserChatRound(pool, 'm1');
    await incrementUserChatRound(pool, 'm1');
    await incrementFeedbackRound(pool, 'm1');
    await finalizeMission(pool, 'm1');

    await createMissionAudit(pool, { missionId: 'm2', goal: 'g-m2' });
    await finalizeMission(pool, 'm2', 'cancelled');

    const m1 = await getMissionAudit(pool, 'm1');
    assert.equal(m1.goal, 'g2');
    assert.equal(m1.total_tokens, 60);
    assert.equal(m1.user_chat_rounds, 2);
    assert.equal(m1.feedback_rounds, 1);
    assert.equal(m1.status, 'completed');

    const m2 = await getMissionAudit(pool, 'm2');
    assert.equal(m2.status, 'cancelled');

    // 重复创建不新增行
    const cnt = await pool.withConnection((db) => db.get('SELECT COUNT(1) AS cnt FROM maf_mission_audits'));
    assert.equal(cnt.cnt, 2);

    const all = await listMissionAudits(pool);
    const missionIds = all.map((r) => r.mission_id);
    assert.ok(missionIds.includes('m1'));
    assert.ok(missionIds.includes('m2'));
    assert.equal((await listMissionAudits(pool, 1)).length, 1);

    assert.equal(await getMissionAudit(pool, 'nope'), undefined);
  });

  it('UT-BE-COV-15: ensureAiAuditColumns 旧表补列且幂等', async () => {
    const pool = makeTmpPool();
    await pool.withConnection(async (db) => {
      await db.exec(`
        CREATE TABLE ai_audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          request_id TEXT,
          client_id TEXT,
          status_code INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      await db.run(`INSERT INTO ai_audit_logs (request_id, client_id, status_code) VALUES ('r-old', 'c-old', 200)`);
    });

    await ensureAiAuditColumns(pool);
    await assert.doesNotReject(() => ensureAiAuditColumns(pool));

    const cols = await pool.withConnection((db) => db.all('PRAGMA table_info(ai_audit_logs)'));
    const typeOf = (name) => cols.find((c) => c.name === name)?.type;
    assert.equal(typeOf('upstream_status'), 'INTEGER');
    assert.equal(typeOf('upstream_reached'), 'INTEGER');
    assert.equal(typeOf('token_source'), 'TEXT');
    // 幂等：每列只出现一次
    for (const name of ['upstream_status', 'upstream_reached', 'token_source']) {
      assert.equal(cols.filter((c) => c.name === name).length, 1);
    }

    // 旧行不回填
    const row = await pool.withConnection((db) => db.get(`SELECT * FROM ai_audit_logs WHERE request_id = 'r-old'`));
    assert.equal(row.upstream_status, null);
    assert.equal(row.upstream_reached, null);
    assert.equal(row.token_source, null);
  });
});
