/**
 * 真实全栈冒烟（E18）契约测试：结论判定纯函数 + 默认质量门禁不接入冒烟。
 * 用例 ID 与 docs/test_cases.md §2.64 对齐（UT-SMOKE-*）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeSmokeRun } from '../../../scripts/smoke/judge-smoke.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../../..');

const PASS_OUTPUT = '  ✓ 1 SMOKE-01 (510ms)\n  5 passed (4.4s)\n';

describe('2.64 真实全栈冒烟（E18）结论判定与默认流程隔离', () => {
  it('UT-SMOKE-01: 退出 0 且全部通过 → PASS', () => {
    const v = judgeSmokeRun({ exitCode: 0, output: PASS_OUTPUT });
    assert.equal(v.status, 'PASS');
    assert.equal(v.pass, 5);
    assert.equal(v.fail, 0);
  });

  it('UT-SMOKE-02: 存在失败用例（即使退出码异常）→ FAIL，原因为 failed_tests 或 nonzero_exit', () => {
    const failOutput = '  1 failed\n  4 passed (4.0s)\n';
    const v = judgeSmokeRun({ exitCode: 1, output: failOutput });
    assert.equal(v.status, 'FAIL');
    assert.equal(v.fail, 1);
    assert.equal(v.pass, 4);
    assert.equal(v.reason, 'nonzero_exit');

    const v2 = judgeSmokeRun({ exitCode: 0, output: failOutput });
    assert.equal(v2.status, 'FAIL');
    assert.equal(v2.reason, 'failed_tests');
  });

  it('UT-SMOKE-03: 退出 0 但零通过（静默空跑）→ FAIL，不得放行', () => {
    const v = judgeSmokeRun({ exitCode: 0, output: 'No tests found\n' });
    assert.equal(v.status, 'FAIL');
    assert.equal(v.reason, 'no_tests_passed');
  });

  it('UT-SMOKE-04: 浏览器缺失等工具链问题不得静默 SKIP，手动/部署前运行必须 FAIL', () => {
    const v = judgeSmokeRun({
      exitCode: 1,
      output: "browserType.launch: Executable doesn't exist at /x/chrome-headless-shell\n",
    });
    assert.equal(v.status, 'FAIL');
  });

  it('UT-SMOKE-05: 默认质量门禁（qa-report / format / pre-commit / qa.yml）不接入冒烟', () => {
    const files = [
      'scripts/qa-report.sh',
      'scripts/format-qa-report.js',
      '.githooks/pre-commit',
      '.github/workflows/qa.yml',
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(PROJECT_ROOT, rel), 'utf8');
      assert.equal(
        /run-real-smoke|playwright\.smoke\.config|smoke\.yml/.test(src),
        false,
        `${rel} 不得调用真实冒烟（默认流程须保持不变）`,
      );
    }
  });

  it('UT-SMOKE-06: 冒烟工作流仅手动 / 可复用触发，不挂 push、pull_request、schedule', () => {
    const wfPath = path.join(PROJECT_ROOT, '.github', 'workflows', 'smoke.yml');
    assert.ok(fs.existsSync(wfPath), '.github/workflows/smoke.yml 必须存在');
    const src = fs.readFileSync(wfPath, 'utf8');
    const onBlock = src.slice(src.indexOf('\non:'), src.indexOf('\njobs:'));
    assert.match(onBlock, /workflow_dispatch:/, '须支持手动触发');
    assert.match(onBlock, /workflow_call:/, '须支持被部署流程复用');
    assert.equal(/^\s*(push|pull_request|schedule):/m.test(onBlock), false, '不得自动触发');
  });

  it('UT-SMOKE-07: 发布流程在推送 ECS 前依赖冒烟（复用 smoke.yml，失败即阻断）', () => {
    const src = fs.readFileSync(path.join(PROJECT_ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
    assert.match(src, /^\s{2}smoke:\s*\n\s+name:[^\n]*\n\s+uses:\s*\.\/\.github\/workflows\/smoke\.yml/m, 'deploy.yml 须以 uses 复用 smoke.yml');
    assert.match(src, /build-and-deploy:[\s\S]*?needs:\s*smoke/, 'build-and-deploy 须 needs: smoke');
  });

  it('UT-SMOKE-08: 发布后只读探活位于 ECS 切换之后、摘要之前，且校验 /api/health 的 ok', () => {
    const src = fs.readFileSync(path.join(PROJECT_ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
    const sshIdx = src.indexOf('SSH 触发 ECS 零编译原子部署');
    const probeIdx = src.indexOf('发布后只读探活');
    const summaryIdx = src.indexOf('写入部署摘要');
    assert.ok(sshIdx > 0 && probeIdx > sshIdx, '探活须在 ECS 原子部署步骤之后');
    assert.ok(summaryIdx > probeIdx, '探活须在部署摘要步骤之前');
    assert.match(src, /curl[\s\S]*?\$\{PROBE_BASE\}\/api\/health/, '须请求 /api/health');
    assert.match(src, /grep -Eq '"ok"\[\[:space:\]\]\*:\[\[:space:\]\]\*true'/, '须校验 ok:true');
    assert.equal(/\bjq\b/.test(src.slice(probeIdx, summaryIdx)), false, '探活不依赖 jq');
  });
});
