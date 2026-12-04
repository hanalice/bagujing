/**
 * E152：db/problem-repo.js 覆盖补强。
 * 用例 ID 对齐 docs/test_cases.md §2.63（UT-BE-COV-06 ~ 11）。
 * 每个用例使用 os.tmpdir() 下独立 SQLite 文件，用后关闭并删除（含 -wal/-shm）。
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlitePool } from '../db/sqlite-pool.js';
import {
  countProblems,
  getProblemById,
  getProblemRawById,
  initProblemSchema,
  listProblemCompanies,
  listProblemKeyPoints,
  listProblems,
  upsertProblem,
} from '../db/problem-repo.js';

/** UT-BE-COV-06 约定的共享夹具（P5 无 brief_name，应被跳过）。 */
const P1 = { id: 1, groupId: 10, type: 1, brief_name: 'Two Sum', count: 3, level: 1, freq: 0.005, keyPoints: ['数组', '哈希'], companies: ['字节', '阿里'] };
const P2 = { id: 2, groupId: 10, brief_name: 'LRU Cache', level: 2, freq: 0.02, keyPoints: ['链表'], companies: ['腾讯'] };
const P3 = { id: 3, groupId: 20, brief_name: 'Merge Intervals', level: 2, freq: 0.08, keyPoints: ['数组', '排序'], companies: ['字节'] };
const P4 = { id: 4, groupId: 20, brief_name: 'Word Ladder', level: 1, freq: 0.01, kps: ['图'], corps: ['美团'] };
const P5 = { id: 5, groupId: 20 };

const cleanups = [];

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

/** 建立隔离 SQLite 池并登记清理（close + 删除 db/-wal/-shm/-journal 与临时目录）。 */
function makeTmpPool() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bagujing-problem-cov-'));
  const filename = path.join(dir, 'test.db');
  const pool = createSqlitePool({ filename, max: 2 });
  cleanups.push(async () => {
    await pool.closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return pool;
}

/** 建库并写入 P1~P5，最后把 P1 的 level 改为 3（与 UT-BE-COV-07 前置一致）。 */
async function seedFixtures(pool) {
  await initProblemSchema(pool);
  for (const p of [P1, P2, P3, P4, P5]) {
    await upsertProblem(pool, p);
  }
  await upsertProblem(pool, { ...P1, level: 3 });
}

const ids = (res) => res.list.map((x) => x.id);

describe('E152: problem-repo 覆盖', () => {
  it('UT-BE-COV-06: upsertProblem 字段映射、别名与缺名跳过', async () => {
    const pool = makeTmpPool();
    await initProblemSchema(pool);
    for (const p of [P1, P2, P3, P4, P5]) {
      await upsertProblem(pool, p);
    }

    const p1 = await getProblemById(pool, 1);
    assert.equal(p1.categoryId, 10);
    assert.equal(p1.briefName, 'Two Sum');
    assert.equal(p1.freq, 0.005);
    assert.deepEqual(p1.keyPoints, ['数组', '哈希']);
    assert.deepEqual(p1.companies, ['字节', '阿里']);

    const p4 = await getProblemById(pool, 4);
    assert.deepEqual(p4.keyPoints, ['图']);
    assert.deepEqual(p4.companies, ['美团']);

    assert.equal(await getProblemById(pool, 5), undefined);
    assert.equal(await countProblems(pool), 4);

    await upsertProblem(pool, { ...P1, level: 3 });
    assert.equal((await getProblemById(pool, 1)).level, 3);
    assert.equal(await countProblems(pool), 4);

    const raw = await getProblemRawById(pool, 1);
    assert.equal(JSON.parse(raw.raw_json).id, 1);

    assert.equal(await getProblemById(pool, 'abc'), undefined);
    assert.equal(await getProblemById(pool, 999), undefined);
  });

  it('UT-BE-COV-07: listProblems 倒序、游标与 limit 归一', async () => {
    const pool = makeTmpPool();
    await seedFixtures(pool);

    const page1 = await listProblems(pool, { limit: 2 });
    assert.deepEqual(ids(page1), [4, 3]);
    assert.equal(page1.nextCursor, 3);

    const page2 = await listProblems(pool, { limit: 2, cursor: 3 });
    assert.deepEqual(ids(page2), [2, 1]);
    assert.equal(page2.nextCursor, 1);

    const page3 = await listProblems(pool, { cursor: 1 });
    assert.deepEqual(page3.list, []);
    assert.equal(page3.nextCursor, null);

    // limit 非法/为 0 回落 10；超大夹到 100；均返回全部 4 条
    assert.equal((await listProblems(pool, { limit: 0 })).list.length, 4);
    assert.equal((await listProblems(pool, { limit: 'x' })).list.length, 4);
    assert.equal((await listProblems(pool, { limit: 1000 })).list.length, 4);

    // 空串游标等价不传
    assert.deepEqual(ids(await listProblems(pool, { cursor: '' })), [4, 3, 2, 1]);
  });

  it('UT-BE-COV-08: listProblems / countProblems 单维过滤', async () => {
    const pool = makeTmpPool();
    await seedFixtures(pool);

    /** 校验某过滤条件下 list 与 count 一致，并返回 id 列表。 */
    async function check(filter, expectedIds) {
      const res = await listProblems(pool, filter);
      assert.deepEqual(ids(res), expectedIds, JSON.stringify(filter));
      assert.equal(await countProblems(pool, filter), res.list.length, `count ${JSON.stringify(filter)}`);
    }

    await check({ categoryId: 10 }, [2, 1]);
    await check({ categoryId: '' }, [4, 3, 2, 1]);
    await check({}, [4, 3, 2, 1]);
    await check({ keyword: '  LRU ' }, [2]);
    await check({ keyword: 123 }, [4, 3, 2, 1]);
    await check({ company: '字节' }, [3, 1]);
    await check({ level: 2 }, [3, 2]);
    await check({ level: 1 }, [4]);
    await check({ level: '' }, [4, 3, 2, 1]);
    await check({ keyPoint: '数组' }, [3, 1]);

    assert.equal(await countProblems(pool, { categoryId: 10 }), 2);
    assert.equal(await countProblems(pool, { categoryId: '' }), 4);
    assert.equal(await countProblems(pool), 4);
    assert.equal(await countProblems(pool, { keyword: 123 }), 4);
  });

  it('UT-BE-COV-09: freqRange 分档边界与组合过滤', async () => {
    const pool = makeTmpPool();
    await seedFixtures(pool);

    assert.deepEqual(ids(await listProblems(pool, { freqRange: 'low' })), [1]);
    // 边界值 0.01 归 medium
    assert.deepEqual(ids(await listProblems(pool, { freqRange: 'medium' })), [4, 2]);
    assert.deepEqual(ids(await listProblems(pool, { freqRange: 'high' })), [3]);
    assert.equal(await countProblems(pool, { freqRange: 'low' }), 1);
    assert.equal(await countProblems(pool, { freqRange: 'medium' }), 2);
    assert.equal(await countProblems(pool, { freqRange: 'high' }), 1);

    // 未知值不过滤
    assert.deepEqual(ids(await listProblems(pool, { freqRange: 'x' })), [4, 3, 2, 1]);
    assert.equal(await countProblems(pool, { freqRange: 'x' }), 4);

    const combo = { categoryId: 10, level: 2, freqRange: 'medium' };
    assert.deepEqual(ids(await listProblems(pool, combo)), [2]);
    assert.equal(await countProblems(pool, combo), 1);

    const none = { categoryId: 10, level: 1, freqRange: 'high' };
    const noneRes = await listProblems(pool, none);
    assert.deepEqual(noneRes.list, []);
    assert.equal(noneRes.nextCursor, null);
    assert.equal(await countProblems(pool, none), 0);
  });

  it('UT-BE-COV-10: listProblemCompanies / listProblemKeyPoints 去重与排序', async () => {
    const pool = makeTmpPool();
    await seedFixtures(pool);
    const sortZh = (set) => Array.from(new Set(set)).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));

    const allCompanies = await listProblemCompanies(pool);
    assert.deepEqual(allCompanies, sortZh(['字节', '阿里', '腾讯', '美团']));
    assert.equal(allCompanies.length, 4);

    const cat20Companies = await listProblemCompanies(pool, { categoryId: 20 });
    assert.deepEqual(cat20Companies, sortZh(['字节', '美团']));

    const allKeyPoints = await listProblemKeyPoints(pool);
    assert.deepEqual(allKeyPoints, sortZh(['数组', '哈希', '链表', '排序', '图']));
    assert.equal(allKeyPoints.filter((k) => k === '数组').length, 1);

    const cat20KeyPoints = await listProblemKeyPoints(pool, { categoryId: 20 });
    assert.deepEqual(cat20KeyPoints, sortZh(['数组', '排序', '图']));

    // categoryId:'' 等价不传
    assert.deepEqual(await listProblemCompanies(pool, { categoryId: '' }), allCompanies);
    assert.deepEqual(await listProblemKeyPoints(pool, { categoryId: '' }), allKeyPoints);
  });

  it('UT-BE-COV-11: 脏 JSON 列容错', async () => {
    const pool = makeTmpPool();
    await seedFixtures(pool);
    const sortZh = (arr) => Array.from(new Set(arr)).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));

    await pool.withConnection(async (db) => {
      await db.run(
        `INSERT INTO problems (id, category_id, type, brief_name, count, level, freq, key_points_json, companies_json, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [9, 30, 1, 'Dirty A', 0, 1, 0.1, '{bad', '{"a":1}', '{}'],
      );
      await db.run(
        `INSERT INTO problems (id, category_id, type, brief_name, count, level, freq, key_points_json, companies_json, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [10, 30, 1, 'Dirty B', 0, 1, 0.1, '', '["  ",3," 谷歌 "]', '{}'],
      );
    });

    const dirty = await getProblemById(pool, 9);
    assert.deepEqual(dirty.keyPoints, []);
    assert.deepEqual(dirty.companies, []);

    const companies = await listProblemCompanies(pool);
    assert.ok(companies.includes('谷歌'));
    assert.ok(!companies.includes(''));
    assert.ok(!companies.includes('  '));
    assert.ok(!companies.includes(3));
    assert.deepEqual(companies, sortZh(['字节', '阿里', '腾讯', '美团', '谷歌']));

    // 脏值既不抛错也不混入 keyPoints
    const keyPoints = await listProblemKeyPoints(pool);
    assert.deepEqual(keyPoints, sortZh(['数组', '哈希', '链表', '排序', '图']));
    assert.deepEqual(await listProblemKeyPoints(pool, { categoryId: 30 }), []);
  });
});
