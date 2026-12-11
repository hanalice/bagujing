/**
 * PR Test plan 必须是已经做完的检查，不能留下空勾。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTestPlan } from '../../../scripts/check-pr-test-plan.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('PR Test plan', () => {
  it('UT-PR-PLAN-01: 已勾选的条目通过', () => {
    const result = checkTestPlan('## Test plan\n- [x] ./scripts/qa-report.sh 已通过\n');
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
  });

  it('UT-PR-PLAN-02: 空勾失败', () => {
    const result = checkTestPlan('## Test plan\n- [ ] 对照月报\n- [x] 已看过缺口表\n');
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /空勾：对照月报/);
  });

  it('UT-PR-PLAN-03: 缺少小节或没有任何条目时失败', () => {
    assert.match(checkTestPlan('## Summary\n- 只改了文档\n').errors.join('\n'), /缺少/);
    assert.match(checkTestPlan('## Test plan\n\n没有条目\n').errors.join('\n'), /没有任何/);
  });

  it('UT-PR-PLAN-04: 其它小节的空勾不计入 Test plan', () => {
    const body = ['## 需要你拍板', '- [ ] 待决项', '', '## Test plan', '- [x] 只改了 docs/backlog.md', ''].join('\n');
    assert.equal(checkTestPlan(body).ok, true);
  });

  it('UT-PR-PLAN-05: qa.yml 在 pull_request 上调用本检查', () => {
    const qa = fs.readFileSync(path.join(repoRoot, '.github/workflows/qa.yml'), 'utf8');
    assert.match(qa, /pull_request/);
    assert.match(qa, /check-pr-test-plan\.js/);
  });

  it('UT-PR-PLAN-06: 开 PR 的脚本在 gh pr create 之前调用同一检查', () => {
    const sandbox = fs.readFileSync(path.join(repoRoot, 'scripts/automation/lib/git-sandbox.sh'), 'utf8');
    const monthly = fs.readFileSync(path.join(repoRoot, '.github/workflows/vulnerability-report.yml'), 'utf8');
    const sandboxCheck = sandbox.indexOf('check-pr-test-plan.js');
    const sandboxCreate = sandbox.indexOf('gh pr create');
    const monthlyCheck = monthly.indexOf('check-pr-test-plan.js');
    const monthlyCreate = monthly.indexOf('gh pr create');
    assert.ok(sandboxCheck >= 0 && sandboxCheck < sandboxCreate);
    assert.ok(monthlyCheck >= 0 && monthlyCheck < monthlyCreate);
  });
});
