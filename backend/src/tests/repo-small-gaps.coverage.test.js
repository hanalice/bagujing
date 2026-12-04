/**
 * E152：user-repo / sqlite-pool / upstream-retry 小缺口覆盖补强。
 * 用例 ID 对齐 docs/test_cases.md §2.63（UT-BE-COV-16、17、18）。
 * 数据层用例使用 os.tmpdir() 下独立 SQLite 文件，用后关闭并删除（含 -wal/-shm）。
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlitePool } from '../db/sqlite-pool.js';
import {
  approveUser,
  getUserById,
  initUserSchema,
  listPendingUsers,
  registerUser,
  updateUserPasswordHash,
  updateUserPreferences,
} from '../db/user-repo.js';
import {
  getUpstreamHttpStatus,
  invokeWithRetry,
  isRetryableUpstreamStatus,
  MAX_UPSTREAM_RETRIES,
  resetUpstreamRetryForTests,
} from '../upstream-retry.js';

const cleanups = [];

afterEach(async () => {
  resetUpstreamRetryForTests();
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

/** 建立隔离 SQLite 池并登记清理（closeAll + 删除整个临时目录，含 -wal/-shm）。 */
function makeTmpPool(max = 2) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bagujing-small-cov-'));
  const pool = createSqlitePool({ filename: path.join(dir, 'test.db'), max });
  cleanups.push(async () => {
    await pool.closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return pool;
}

describe('E152: 小缺口覆盖（user-repo / sqlite-pool / upstream-retry）', () => {
  it('UT-BE-COV-16: 用户仓储：审批、偏好、密码哈希写回', async () => {
    const pool = makeTmpPool();
    await initUserSchema(pool);
    const id1 = await registerUser(pool, { username: 'cov-u1', passwordHash: 'plain-1' });
    const id2 = await registerUser(pool, { username: 'cov-u2', passwordHash: 'plain-2' });

    const pendingBefore = (await listPendingUsers(pool)).map((u) => u.id);
    assert.ok(pendingBefore.includes(id1));
    assert.ok(pendingBefore.includes(id2));

    await approveUser(pool, id1);
    const pendingAfter = (await listPendingUsers(pool)).map((u) => u.id);
    assert.deepEqual(pendingAfter, [id2]);
    assert.equal((await getUserById(pool, id1)).status, 'active');
    assert.equal((await getUserById(pool, id2)).status, 'pending');

    await updateUserPreferences(pool, id1, '{"fontSize":18}');
    assert.equal((await getUserById(pool, id1)).preferences_json, '{"fontSize":18}');

    await updateUserPasswordHash(pool, id1, '$2a$hash1');
    assert.equal((await getUserById(pool, id1)).password_hash, '$2a$hash1');
    // 带 WHERE：不波及其它用户
    assert.equal((await getUserById(pool, id2)).password_hash, 'plain-2');
  });

  it('UT-BE-COV-17: SQLite 池预编译语句 get / all', async () => {
    const pool = makeTmpPool(1);

    await pool.withConnection(async (db) => {
      const stmt = await db.prepare('SELECT ? AS v');
      try {
        assert.deepEqual(await stmt.get([7]), { v: 7 });
        assert.deepEqual(await stmt.all([7]), [{ v: 7 }]);
      } finally {
        await stmt.finalize();
      }
    });

    // 不存在的表：prepare 以 reject 暴露错误（max:1 下连接必须仍被归还）
    await assert.rejects(
      pool.withConnection(async (db) => {
        const stmt = await db.prepare('SELECT * FROM no_such_table');
        await stmt.get();
      }),
      /no such table/i,
    );

    // 对已 finalize 的语句调用 get / all 同样 reject 而非挂起
    await pool.withConnection(async (db) => {
      const stmt = await db.prepare('SELECT 1 AS one');
      await stmt.finalize();
      await assert.rejects(stmt.get());
      await assert.rejects(stmt.all());
    });

    // 抛错后连接已归还，max:1 下不死锁
    const row = await Promise.race([
      pool.withConnection((db) => db.get('SELECT 1 AS one')),
      new Promise((_, reject) => setTimeout(() => reject(new Error('withConnection 挂起')), 2000).unref()),
    ]);
    assert.deepEqual(row, { one: 1 });
  });

  it('UT-BE-COV-18: upstream-retry 状态码多来源、可重试判定与默认 sleep', async () => {
    // A：状态码多来源
    assert.equal(getUpstreamHttpStatus({ statusCode: 503 }), 503);
    assert.equal(getUpstreamHttpStatus({ response: { status: 429 } }), 429);
    assert.equal(getUpstreamHttpStatus({ status: 200 }), 200);
    assert.equal(getUpstreamHttpStatus({ status: '503' }), null);
    assert.equal(getUpstreamHttpStatus(null), null);
    assert.equal(getUpstreamHttpStatus('oops'), null);

    // B：可重试判定
    const inputs = [null, NaN, 400, 429, 500, 599, 600];
    assert.deepEqual(inputs.map(isRetryableUpstreamStatus), [false, false, false, true, true, true, false]);

    // C：默认 sleep（真实 setTimeout）重试后成功
    resetUpstreamRetryForTests();
    let calls = 0;
    const okValue = { content: 'ok' };
    const result = await invokeWithRetry(
      async () => {
        calls += 1;
        if (calls <= 2) throw { status: 429 };
        return okValue;
      },
      { jitterMs: [1, 1] },
    );
    assert.equal(result, okValue);
    assert.equal(calls, 1 + MAX_UPSTREAM_RETRIES);

    // 4：恒抛 429 时 reject 的是最后一次抛出的同一对象
    const thrown = [];
    await assert.rejects(
      invokeWithRetry(
        async () => {
          const err = { status: 429, n: thrown.length };
          thrown.push(err);
          throw err;
        },
        { jitterMs: [1, 1] },
      ),
      (err) => {
        assert.strictEqual(err, thrown[thrown.length - 1]);
        return true;
      },
    );
    assert.equal(thrown.length, 1 + MAX_UPSTREAM_RETRIES);
  });
});
