/**
 * E152：db/category-repo.js 覆盖补强。
 * 用例 ID 对齐 docs/test_cases.md §2.63（UT-BE-COV-12、13）。
 * 每个用例使用 os.tmpdir() 下独立 SQLite 文件，用后关闭并删除（含 -wal/-shm）。
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlitePool } from '../db/sqlite-pool.js';
import {
  countCategories,
  createCategoryUpserter,
  deleteCategoryById,
  getCategoryById,
  initCategorySchema,
  listCategories,
  listCategoryGroupNames,
  updateCategoryCount,
  upsertCategory,
} from '../db/category-repo.js';

const cleanups = [];

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

/** 建立隔离 SQLite 池并登记清理（closeAll + 删除整个临时目录，含 -wal/-shm）。 */
function makeTmpPool() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bagujing-category-cov-'));
  const pool = createSqlitePool({ filename: path.join(dir, 'test.db'), max: 2 });
  cleanups.push(async () => {
    await pool.closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return pool;
}

const ids = (res) => res.list.map((x) => x.id);

describe('E152: category-repo 覆盖', () => {
  it('UT-BE-COV-12: 分类仓储 upsert / 读取 / 改数 / 删除', async () => {
    const pool = makeTmpPool();
    await initCategorySchema(pool);

    await upsertCategory(pool, { id: 1, name: '算法', groupName: '基础', type: 1, count: 5, ac: 2, nc: 3 });
    await upsertCategory(pool, { id: 1, name: '算法2', groupName: '基础', type: 1, count: 5, ac: 2, nc: 3 });
    await upsertCategory(pool, { id: 2, name: '网络', groupName: '基础', count: 'x' });

    const c1 = await getCategoryById(pool, 1);
    assert.equal(c1.name, '算法2');
    assert.equal(c1.group_name, '基础');
    assert.equal(c1.count, 5);
    // 覆盖不新增
    assert.equal(await countCategories(pool), 2);

    const c2 = await getCategoryById(pool, 2);
    assert.equal(c2.count, null);

    await updateCategoryCount(pool, 1, 9);
    assert.equal((await getCategoryById(pool, 1)).count, 9);

    await deleteCategoryById(pool, 2);
    assert.equal(await getCategoryById(pool, 2), undefined);

    // finalize 之后同一语句不可再用
    await pool.withConnection(async (db) => {
      const upserter = await createCategoryUpserter(db);
      await upserter.upsert({ id: 3, name: '临时', groupName: '基础' });
      await upserter.finalize();
      await assert.rejects(() => upserter.upsert({ id: 4, name: '不应写入', groupName: '基础' }));
    });
    assert.equal((await getCategoryById(pool, 3)).name, '临时');
    assert.equal(await getCategoryById(pool, 4), undefined);
  });

  it('UT-BE-COV-13: listCategories / countCategories 过滤、游标、分组名', async () => {
    const pool = makeTmpPool();
    await initCategorySchema(pool);
    await upsertCategory(pool, { id: 1, name: '算法', groupName: '基础' });
    await upsertCategory(pool, { id: 2, name: '网络', groupName: '基础' });
    await upsertCategory(pool, { id: 3, name: 'Redis', groupName: '中间件' });
    await upsertCategory(pool, { id: 4, name: '空组', groupName: '  ' });

    const page1 = await listCategories(pool, { limit: 2 });
    assert.deepEqual(ids(page1), [4, 3]);
    assert.equal(page1.nextCursor, 3);
    assert.deepEqual(ids(await listCategories(pool, { cursor: 3, limit: 10 })), [2, 1]);

    const byGroup = await listCategories(pool, { groupNames: ['基础'] });
    assert.deepEqual(ids(byGroup), [2, 1]);
    assert.equal(await countCategories(pool, { groupNames: ['基础'] }), 2);
    // 假值分组名被过滤
    assert.deepEqual(ids(await listCategories(pool, { groupNames: ['基础', '', null] })), [2, 1]);
    assert.equal(await countCategories(pool, { groupNames: ['基础', '', null] }), 2);

    assert.deepEqual(ids(await listCategories(pool, { keyword: ' REDIS ' })), [3]);
    assert.equal(await countCategories(pool, { keyword: ' REDIS ' }), 1);
    // 关键字可经 group_name 命中
    assert.deepEqual(ids(await listCategories(pool, { keyword: '中间' })), [3]);

    // limit 归一
    assert.equal((await listCategories(pool, { limit: 0 })).list.length, 4);
    assert.equal((await listCategories(pool, { limit: 'x' })).list.length, 4);
    assert.equal((await listCategories(pool, { limit: 1000 })).list.length, 4);

    assert.deepEqual(await listCategoryGroupNames(pool), ['中间件', '基础']);

    const none = await listCategories(pool, { keyword: '不存在的关键字' });
    assert.deepEqual(none.list, []);
    assert.equal(none.nextCursor, null);
    assert.equal(await countCategories(pool, { keyword: '不存在的关键字' }), 0);
  });
});
