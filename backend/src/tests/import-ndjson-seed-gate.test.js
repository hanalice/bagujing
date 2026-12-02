/**
 * 已有 SQLite 不被 NDJSON 重放覆盖；只有库不存在或显式 init 才灌入原始条目。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { shouldSeedDatabase } from '../../scripts/import-ndjson-to-sqlite.js';

describe('NDJSON 导入是否覆盖已有库', () => {
  it('库已存在且未要求 init 时不导入', () => {
    assert.equal(shouldSeedDatabase(true, false), false);
  });

  it('库不存在时导入，用来建立第一份数据库', () => {
    assert.equal(shouldSeedDatabase(false, false), true);
  });

  it('显式 init 时即使库已存在也用原始条目重建', () => {
    assert.equal(shouldSeedDatabase(true, true), true);
    assert.equal(shouldSeedDatabase(false, true), true);
  });
});
