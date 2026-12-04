/**
 * E152：util/read-ndjson.js 单元（readNdjson / createNdjsonLineReader）。
 * 用例 ID 对齐 docs/test_cases.md §2.63（UT-BE-COV-01 ~ 05）。
 * 所有夹具文件均写入 os.tmpdir() 下的独立目录，用后删除。
 */
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readNdjson, { createNdjsonLineReader } from '../util/read-ndjson.js';

/** 给异步操作加超时兜底，避免读取器挂起拖死整套测试。 */
function withTimeout(promise, ms = 1000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

describe('E152: read-ndjson 覆盖', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bagujing-ndjson-'));
  });

  afterEach(() => {
    mock.restoreAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** 在临时目录写入夹具文件并返回路径。 */
  function writeFixture(name, content) {
    const p = path.join(dir, name);
    fs.writeFileSync(p, content, 'utf8');
    return p;
  }

  it('UT-BE-COV-01: readNdjson 坏行跳过、好行保留', async () => {
    const p = writeFixture('mixed.ndjson', '{"id":1}\nnot-json\n{"id":2}\n');
    const errSpy = mock.method(console, 'error', () => {});

    const rows = await readNdjson(p);

    assert.deepEqual(rows, [{ id: 1 }, { id: 2 }]);
    assert.equal(rows.length, 2);
    // 实际行为：readNdjson 先 trim() 整个内容，末尾换行不会产生空行，故只有坏行触发 1 次 error
    assert.equal(errSpy.mock.callCount(), 1);
    assert.equal(errSpy.mock.calls[0].arguments[0], 'Invalid JSON line, skip:');
    assert.equal(typeof errSpy.mock.calls[0].arguments[1], 'string');
  });

  it('UT-BE-COV-02: readNdjson 文件不存在返回空数组', async () => {
    const missing = path.join(dir, 'no-such-file.ndjson');
    const errSpy = mock.method(console, 'error', () => {});

    const rows = await readNdjson(missing);

    assert.ok(Array.isArray(rows));
    assert.equal(rows.length, 0);
    assert.equal(errSpy.mock.callCount(), 1);
    const first = errSpy.mock.calls[0].arguments[0];
    assert.ok(first.includes('Error reading file'));
    assert.ok(first.includes(missing));
  });

  it('UT-BE-COV-03: createNdjsonLineReader 逐行拉取并 trim', async () => {
    const p = writeFixture('lines.ndjson', 'a\r\n b \nc\n');
    const r = createNdjsonLineReader(p);
    try {
      assert.deepEqual(await withTimeout(r.next()), { done: false, value: 'a' });
      assert.deepEqual(await withTimeout(r.next()), { done: false, value: 'b' });
      assert.deepEqual(await withTimeout(r.next()), { done: false, value: 'c' });
      assert.deepEqual(await withTimeout(r.next()), { done: true, value: undefined });
      // 结束后再次拉取依旧为 done
      assert.deepEqual(await withTimeout(r.next()), { done: true, value: undefined });
    } finally {
      assert.doesNotThrow(() => r.close());
    }
  });

  it('UT-BE-COV-04: createNdjsonLineReader 中途 close() 幂等', async () => {
    const p = writeFixture('many.ndjson', 'l1\nl2\nl3\nl4\n');
    const r = createNdjsonLineReader(p);

    const first = await withTimeout(r.next());
    assert.deepEqual(first, { done: false, value: 'l1' });

    assert.doesNotThrow(() => r.close());
    assert.doesNotThrow(() => r.close());

    // 实际行为：close() 前 readline 已把同一数据块内的后续行放入内部队列，
    // close 后 next() 会先吐出这些已缓冲的行（按序），随后必然 done:true，且不挂起。
    const remaining = ['l2', 'l3', 'l4'];
    const drained = [];
    let res = await withTimeout(r.next());
    while (!res.done) {
      drained.push(res.value);
      assert.ok(drained.length <= remaining.length, '不应读出多于文件剩余行数');
      res = await withTimeout(r.next());
    }
    assert.deepEqual(res, { done: true, value: undefined });
    assert.deepEqual(drained, remaining.slice(0, drained.length));
    // 终态稳定
    assert.deepEqual(await withTimeout(r.next()), { done: true, value: undefined });
  });

  it('UT-BE-COV-05: createNdjsonLineReader 空文件立即结束', async () => {
    const p = writeFixture('empty.ndjson', '');
    const r = createNdjsonLineReader(p);
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);

    try {
      const res = await withTimeout(r.next());
      assert.deepEqual(res, { done: true, value: undefined });
      // 给事件循环一个 tick，确认没有未处理的 error / rejection
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(unhandled.length, 0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      r.close();
    }
  });
});
