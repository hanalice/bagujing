/**
 * 日修规格阶段只接受第 2 章之后的验收表改动，或整份手册不动。
 * 第 1 章是策略，改它判失败。手册未改时不要求出现队列编号。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const LIB = path.join(ROOT, 'scripts/automation/lib/spec-doc.sh');
const DAILY_FIX = path.join(ROOT, 'scripts/automation/daily-fix.sh');
const TEST_CASES = path.join(ROOT, 'docs/test_cases.md');

const STRATEGY = `## 1. 测试策略矩阵 (Testing Strategy)

分层策略，不写具体条目。

## 2. 单元测试用例

| ID | 用例标题 | 描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-OLD-01 | 已有 | 前置 | 结果 |
`;

/**
 * 调用 spec_phase_ok_files，返回 OK 或 FAIL:reason。
 * @param {string} base
 * @param {string} now
 * @param {string} id
 */
function judge(base, now, id) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-doc-'));
  const baseFile = path.join(dir, 'base.md');
  const nowFile = path.join(dir, 'now.md');
  fs.writeFileSync(baseFile, base);
  fs.writeFileSync(nowFile, now);
  const out = execFileSync(
    'bash',
    [
      '-c',
      'set -euo pipefail; source "$1"; if spec_phase_ok_files "$2" "$3" "$4"; then echo OK; else echo "FAIL:$SPEC_FAIL_REASON"; fi',
      'bash',
      LIB,
      baseFile,
      nowFile,
      id,
    ],
    { encoding: 'utf8' },
  ).trim();
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

describe('spec-doc', () => {
  it('改第 1 章判 chapter1', () => {
    const now = STRATEGY.replace('不写具体条目。', '不写具体条目。\n- **S99**：抄了一条契约。');
    assert.equal(judge(STRATEGY, now, 'S99'), 'FAIL:chapter1');
  });

  it('第 2 章新增用例表行判通过', () => {
    const now = `${STRATEGY}| UT-NEW-01 | 新用例 | 前置 | 预期 |\n`;
    assert.equal(judge(STRATEGY, now, 'S99'), 'OK');
  });

  it('第 2 章只改散文判 not_table', () => {
    const now = STRATEGY.replace('单元测试用例', '单元测试用例（补了一句契约）');
    assert.equal(judge(STRATEGY, now, 'S99'), 'FAIL:not_table');
  });

  it('手册未改时通过，不要求章节出现队列编号', () => {
    assert.equal(judge(STRATEGY, STRATEGY, 'S335'), 'OK');
    const only151 = `${STRATEGY}\n对应 **E151**。\n`;
    assert.equal(judge(only151, only151, 'E15'), 'OK');
  });

  it('第 2 章新增 AC 验收行判通过', () => {
    const now = `${STRATEGY}| AC-CHAT-09 | 新的可见结果 | 用户发送后 | 看到提示 |\n`;
    assert.equal(judge(STRATEGY, now, 'S335'), 'OK');
  });

  it('第 1 章与用例行同时改仍判 chapter1', () => {
    const now = STRATEGY.replace('不写具体条目。', '不写具体条目。\n- **S99**') + '| UT-NEW-01 | 新 | 前置 | 预期 |\n';
    assert.equal(judge(STRATEGY, now, 'S99'), 'FAIL:chapter1');
  });
});

describe('daily-fix 规格提示词', () => {
  it('禁止改第 1 章，且不再强制任意 diff', () => {
    const src = fs.readFileSync(DAILY_FIX, 'utf8');
    assert.match(src, /禁止改第 1 章/);
    assert.doesNotMatch(src, /仍须把对应用例/);
    assert.match(src, /spec_phase_ok/);
  });
});

describe('test_cases 第 1 章', () => {
  it('策略章不再抄条目契约', () => {
    const text = fs.readFileSync(TEST_CASES, 'utf8');
    const chapter1 = text.split(/^## 2\./m)[0];
    assert.match(chapter1, /测试策略矩阵/);
    assert.match(chapter1, /本章只写分层/);
    assert.doesNotMatch(chapter1, /\*\*不做\*\*/);
    assert.doesNotMatch(chapter1, /E152/);
  });
});
