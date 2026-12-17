/**
 * E15：历史行覆盖率前后端各 ≥60% 才放行（严格小于 60 拦截，恰好 60 放行）。
 * 用例 ID 与 docs/ops-test-cases.md §2.61 对齐。
 * 测法：临时 results.json + QA_REPORT_PATH 隔离写报告，spawnSync 调 format-qa-report.js；
 * 其余静态读脚本、钩子、工作流。不联网、不跑真实覆盖率采集。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '../../backend');
const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');
const SCRIPTS_DIR = path.join(PROJECT_ROOT, 'scripts');
const QA_REPORT_SH = path.join(SCRIPTS_DIR, 'qa-report.sh');
const FORMAT_QA_REPORT_JS = path.join(SCRIPTS_DIR, 'format-qa-report.js');
const PRE_COMMIT = path.join(PROJECT_ROOT, '.githooks', 'pre-commit');
const QA_YML = path.join(PROJECT_ROOT, '.github', 'workflows', 'qa.yml');
const BACKEND_PACKAGE_JSON = path.join(BACKEND_ROOT, 'package.json');
const FRONTEND_VITEST_CONFIG = path.join(PROJECT_ROOT, 'frontend', 'vitest.config.ts');

/**
 * 构造通过态 payload（两端采集 exit 0，Lines 经预解析字段注入）。
 * @param {object} [overrides]
 */
function basePayload(overrides = {}) {
  return {
    backendCode: 0,
    backendOutput: '# tests 1\n# pass 1\n# fail 0\n# duration_ms 10.0\n',
    frontendCode: 0,
    frontendOutput: 'Tests 4 passed\n1 passed (1.0s)\n',
    dbCode: 0,
    dbOutput: 'QA_DB_VERIFY_SKIPPED\n',
    backendLintCode: 0,
    backendLintOutput: '✖ 0 problems (0 errors, 0 warnings)\n',
    backendCoverageCode: 0,
    backendCoverageOutput: '',
    frontendCoverageCode: 0,
    frontendCoverageOutput: '',
    backendLineCoveragePct: 80,
    frontendLineCoveragePct: 80,
    ...overrides,
  };
}

/**
 * 写入临时 results.json 并调用 format-qa-report.js，报告写到隔离路径。
 * @param {object} payload
 * @param {Record<string, string>} [envExtra]
 */
function runFormat(payload, envExtra = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-cov-e15-'));
  const jsonPath = path.join(tmpDir, 'results.json');
  const reportPath = path.join(tmpDir, 'qa_report.md');
  fs.writeFileSync(jsonPath, JSON.stringify(payload), 'utf8');
  try {
    const run = spawnSync(process.execPath, [FORMAT_QA_REPORT_JS, jsonPath], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      env: { ...process.env, QA_GATE: '', ...envExtra, QA_REPORT_PATH: reportPath },
    });
    const report = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : '';
    return {
      status: run.status,
      stdout: run.stdout || '',
      stderr: run.stderr || '',
      combined: `${run.stdout || ''}\n${run.stderr || ''}`,
      report,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * 取报告中含指定标签的表格行（套件表与 §1.1 各一行）。
 * @param {string} report
 * @param {string} label 如 `**后端覆盖率采集**`、`**后端 (backend)**`
 */
function tableRow(report, label) {
  return report.split('\n').find((line) => line.includes(label)) || '';
}

/**
 * 取报告某个 `### x.y` 小节正文（到下一个 ### 或 --- 为止）。
 * @param {string} report
 * @param {string} heading 如 `### 2.4`
 */
function section(report, heading) {
  const start = report.indexOf(heading);
  if (start < 0) return '';
  const rest = report.slice(start + heading.length);
  const end = rest.search(/\n(?:###\s|---)/);
  return end < 0 ? rest : rest.slice(0, end);
}

const BE_SUITE = '**后端覆盖率采集**';
const FE_SUITE = '**前端覆盖率采集**';
const BE_METRIC = '**后端 (backend)**';
const FE_METRIC = '**前端 (frontend)**';

describe('2.61 历史行覆盖率前后端各 ≥60% 才放行（E15）', () => {
  it('UT-QA-COV-GATE-01: 后端 Lines 低于 60% → 门禁非 0', () => {
    const r = runFormat(basePayload({ backendLineCoveragePct: 59.99, frontendLineCoveragePct: 80 }));
    assert.equal(r.status, 1, r.combined);
    assert.match(r.stderr, /质量门禁未通过/);
    assert.match(tableRow(r.report, BE_SUITE), /❌ FAIL/);
    assert.match(tableRow(r.report, FE_SUITE), /✅ PASS/);
    assert.match(tableRow(r.report, BE_METRIC), /59\.99%[\s\S]*❌ FAIL/u);
    assert.match(tableRow(r.report, FE_METRIC), /80%[\s\S]*✅ PASS/u);
    assert.match(r.report, /总体验收状态\*\*：❌/u, '总体状态须为 FAIL（进入 hasBlockingFailure）');
  });

  it('UT-QA-COV-GATE-02: 前端 Lines 低于 60% → 门禁非 0', () => {
    const r = runFormat(basePayload({ backendLineCoveragePct: 80, frontendLineCoveragePct: 59.99 }));
    assert.equal(r.status, 1, r.combined);
    assert.match(tableRow(r.report, FE_SUITE), /❌ FAIL/);
    assert.match(tableRow(r.report, BE_SUITE), /✅ PASS/);
    assert.match(tableRow(r.report, FE_METRIC), /59\.99%[\s\S]*❌ FAIL/u);
    assert.match(r.report, /总体验收状态\*\*：❌/u, '其它 PASS 套件不得掩盖为整体 0');
  });

  it('UT-QA-COV-GATE-03: 两端均低于 60% → 非 0，两端都被点名', () => {
    const r = runFormat(basePayload({ backendLineCoveragePct: 12.3, frontendLineCoveragePct: 5 }));
    assert.equal(r.status, 1, r.combined);
    assert.match(tableRow(r.report, BE_SUITE), /❌ FAIL/);
    assert.match(tableRow(r.report, FE_SUITE), /❌ FAIL/);
    const be = section(r.report, '### 2.4');
    const fe = section(r.report, '### 2.5');
    assert.match(be, /12\.3%/);
    assert.match(be, /60%/);
    assert.match(fe, /5%/);
    assert.match(fe, /60%/);
  });

  it('UT-QA-COV-GATE-04: 恰好 60% 放行（边界）', () => {
    // A：预解析字段
    const a = runFormat(basePayload({ backendLineCoveragePct: 60, frontendLineCoveragePct: 60 }));
    assert.equal(a.status, 0, a.combined);
    assert.match(tableRow(a.report, BE_SUITE), /✅ PASS/);
    assert.match(tableRow(a.report, FE_SUITE), /✅ PASS/);

    // B：经输出解析
    const b = runFormat(
      basePayload({
        backendLineCoveragePct: undefined,
        frontendLineCoveragePct: undefined,
        backendCoverageOutput:
          '# start of coverage report\n# all files                   |  60.00 |    50.00 |   50.00 | \n# end of coverage report\n',
        frontendCoverageOutput: 'Lines        : 60% ( 3/5 )\n',
      }),
    );
    assert.equal(b.status, 0, b.combined);
    assert.match(tableRow(b.report, BE_SUITE), /✅ PASS/);
    assert.match(tableRow(b.report, FE_SUITE), /✅ PASS/);
  });

  it('UT-QA-COV-GATE-05: 两端均 ≥60% 且其它套件通过 → 退出码 0', () => {
    const r = runFormat(basePayload({ backendLineCoveragePct: 70.28, frontendLineCoveragePct: 61.96 }));
    assert.equal(r.status, 0, r.combined);
    assert.match(tableRow(r.report, BE_SUITE), /✅ PASS/);
    assert.match(tableRow(r.report, FE_SUITE), /✅ PASS/);
    assert.match(tableRow(r.report, BE_METRIC), /70\.28%/);
    assert.match(tableRow(r.report, FE_METRIC), /61\.96%/);
    assert.match(r.report, /ALL PASSED/);
  });

  it('UT-QA-COV-GATE-06: 比例过低与采集失败可区分', () => {
    // A：采集 exit 0，比例 40
    const a = runFormat(basePayload({ backendLineCoveragePct: 40 }));
    assert.equal(a.status, 1, a.combined);
    const aSec = section(a.report, '### 2.4');
    assert.match(aSec, /低于 60%/);
    assert.match(aSec, /40%/);
    assert.equal(a.report.includes('采集命令非 0'), false, 'A 不得报采集命令非 0');

    // B：采集命令非 0
    const b = runFormat(
      basePayload({
        backendCoverageCode: 1,
        backendCoverageOutput: 'command not found\n',
        backendLineCoveragePct: undefined,
        frontendLineCoveragePct: 80,
      }),
    );
    assert.equal(b.status, 1, b.combined);
    assert.ok(b.report.includes('采集命令非 0'));
    assert.equal(b.report.includes('低于 60%'), false, 'B 不得报比例过低');

    // C：exit 0 但无法解析 Lines，不得当 0% 报「低于 60%」
    const c = runFormat(
      basePayload({
        backendCoverageOutput: '(no coverage summary)\n',
        backendLineCoveragePct: undefined,
        frontendLineCoveragePct: 80,
      }),
    );
    assert.equal(c.status, 1, c.combined);
    assert.match(c.report, /未解析|N\/A/u);
    assert.equal(c.report.includes('低于 60%'), false, 'C 不得把缺失当 0% 报比例过低');
  });

  it('UT-QA-COV-GATE-07: 硬裁决只认 Lines，Branch/Stmts/Funcs 不参与', () => {
    const outputs = (lines, other) => ({
      backendLineCoveragePct: undefined,
      frontendLineCoveragePct: undefined,
      backendCoverageOutput: `# all files                   |  ${lines} |    ${other} |   ${other} | \n`,
      frontendCoverageOutput: `Statements   : ${other}% ( 1/2 )\nBranches     : ${other}% ( 1/2 )\nFunctions    : ${other}% ( 1/2 )\nLines        : ${lines}% ( 1/2 )\n`,
    });
    // A：Lines 达标，其余再低也放行
    const a = runFormat(basePayload(outputs(65, 10)));
    assert.equal(a.status, 0, a.combined);
    // B：Lines 不达标，其余再高也拦截
    const b = runFormat(basePayload(outputs(59, 99)));
    assert.equal(b.status, 1, b.combined);

    // 静态：阈值比较只读 linePct
    const src = fs.readFileSync(FORMAT_QA_REPORT_JS, 'utf8');
    assert.equal(
      /(?:branchPct|stmtsPct|funcsPct)\s*[<>]=?\s*[\w.]/.test(src),
      false,
      '不得对 branchPct/stmtsPct/funcsPct 做阈值比较',
    );
    assert.match(src, /linePct\s*<\s*COVERAGE_LINES_MIN/);
  });

  it('UT-QA-COV-GATE-08: 既有套件 FAIL 与覆盖率低都阻断且互不掩盖', () => {
    const a = runFormat(
      basePayload({
        backendCode: 1,
        backendOutput: '# tests 1\n# pass 0\n# fail 1\n# duration_ms 5.0\nnot ok 1 - sample\n',
        backendLineCoveragePct: 90,
        frontendLineCoveragePct: 90,
      }),
    );
    assert.equal(a.status, 1, a.combined);
    assert.match(tableRow(a.report, '**后端核心单元测试**'), /❌ FAIL/);
    assert.match(tableRow(a.report, BE_SUITE), /✅ PASS/);
    assert.match(tableRow(a.report, FE_SUITE), /✅ PASS/);

    const b = runFormat(
      basePayload({
        backendLintCode: 1,
        backendLintOutput: '✖ 1 problem (1 error, 0 warnings)\n',
        backendLineCoveragePct: 90,
        frontendLineCoveragePct: 90,
      }),
    );
    assert.equal(b.status, 1, b.combined);
    assert.match(tableRow(b.report, '**后端 lint**'), /❌ FAIL/);
    assert.match(tableRow(b.report, BE_SUITE), /✅ PASS/);
    assert.match(tableRow(b.report, FE_SUITE), /✅ PASS/);

    const c = runFormat(basePayload({ frontendLineCoveragePct: 59 }));
    assert.equal(c.status, 1, c.combined);
    assert.match(tableRow(c.report, FE_SUITE), /❌ FAIL/);
    for (const label of ['**后端核心单元测试**', '**后端 lint**', '**前端单元与 E2E 测试**', BE_SUITE]) {
      assert.match(tableRow(c.report, label), /✅ PASS/, `${label} 应为 PASS`);
    }
  });

  it('UT-QA-COV-GATE-09: QA_GATE=off 仍可放行，覆盖率结论保留', () => {
    const r = runFormat(basePayload({ backendLineCoveragePct: 12, frontendLineCoveragePct: 12 }), {
      QA_GATE: 'off',
    });
    assert.equal(r.status, 0, r.combined);
    assert.match(r.combined, /QA_GATE=off/);
    assert.match(tableRow(r.report, BE_METRIC), /❌ FAIL/);
    assert.match(tableRow(r.report, FE_METRIC), /❌ FAIL/);
    assert.equal(r.report.includes('ALL PASSED'), false);
  });

  it('UT-QA-COV-GATE-10: 覆盖率字段缺失（旧载荷）不触发 60% 裁决', () => {
    const payload = basePayload();
    for (const key of Object.keys(payload)) {
      if (/Coverage/.test(key)) delete payload[key];
    }
    const r = runFormat(payload);
    assert.equal(r.status, 0, r.combined);
    assert.match(tableRow(r.report, BE_SUITE), /SKIPPED/);
    assert.match(tableRow(r.report, FE_SUITE), /SKIPPED/);
    assert.match(tableRow(r.report, BE_METRIC), /N\/A/);
    assert.match(tableRow(r.report, FE_METRIC), /N\/A/);
    assert.equal(r.report.includes('低于 60%'), false, '缺失不得当 0% 判低于 60%');
  });

  it('UT-QA-COV-GATE-11: 本地钩子与 qa.yml 经同一入口 qa-report.sh 拦截', () => {
    const hook = fs.readFileSync(PRE_COMMIT, 'utf8');
    assert.match(hook, /if\s+!\s+\.\/scripts\/qa-report\.sh/, 'pre-commit 须调用 qa-report.sh 并判非 0');
    const afterCall = hook.slice(hook.indexOf('./scripts/qa-report.sh'));
    assert.match(afterCall, /exit 1/, 'qa-report.sh 非 0 → exit 1');

    const yml = fs.readFileSync(QA_YML, 'utf8');
    const stepStart = yml.indexOf('- name: 运行全栈质量门禁');
    assert.ok(stepStart >= 0, 'qa.yml 须有「运行全栈质量门禁」步骤');
    const rest = yml.slice(stepStart + 1);
    const nextStep = rest.search(/\n\s*- name:/);
    const step = nextStep < 0 ? rest : rest.slice(0, nextStep);
    assert.match(step, /run:\s*\.\/scripts\/qa-report\.sh/);
    assert.equal(/continue-on-error:\s*true/.test(step), false, '该步骤不得 continue-on-error');

    const sh = fs.readFileSync(QA_REPORT_SH, 'utf8');
    assert.match(sh, /node\s+"\$PROJECT_ROOT\/scripts\/format-qa-report\.js"[^\n]*\n(?:[^\n]*\n)*?GATE_CODE=\$\?/);
    assert.match(sh, /exit\s+\$GATE_CODE/, 'qa-report.sh 须以 GATE_CODE 退出');

    // 仓库内不得另有第二处覆盖率 60% 阈值比较（唯一裁决点是 format-qa-report.js）
    const candidates = [
      ...fs.readdirSync(SCRIPTS_DIR).map((f) => path.join(SCRIPTS_DIR, f)),
      ...fs.readdirSync(path.dirname(PRE_COMMIT)).map((f) => path.join(path.dirname(PRE_COMMIT), f)),
      ...fs.readdirSync(path.dirname(QA_YML)).map((f) => path.join(path.dirname(QA_YML), f)),
    ].filter((f) => fs.statSync(f).isFile() && f !== FORMAT_QA_REPORT_JS);
    for (const file of candidates) {
      const text = fs.readFileSync(file, 'utf8');
      if (!/coverage|覆盖率/i.test(text)) continue;
      assert.equal(
        /(?:-lt|-ge|[<>]=?)\s*60\b/.test(text),
        false,
        `${path.relative(PROJECT_ROOT, file)} 不得另设覆盖率 60% 阈值`,
      );
    }
  });

  it('UT-QA-COV-GATE-12: 不靠缩小口径过门槛', () => {
    const pkg = JSON.parse(fs.readFileSync(BACKEND_PACKAGE_JSON, 'utf8'));
    const script = pkg.scripts?.['test:coverage'] || '';
    assert.match(script, /--test-coverage-include=src\/\*\*/);
    assert.match(script, /--test-coverage-exclude=src\/tests\/\*\*/);

    const vitestSrc = fs.readFileSync(FRONTEND_VITEST_CONFIG, 'utf8');
    const coverageBlock = vitestSrc.slice(vitestSrc.indexOf('coverage:'));
    const include = coverageBlock.match(/include:\s*\[([^\]]*)\]/)?.[1] || '';
    const exclude = coverageBlock.match(/exclude:\s*\[([^\]]*)\]/)?.[1] || '';
    assert.match(include, /src\/\*\*/, 'coverage.include 须为 src/** 级别');
    assert.equal(/e2e/.test(include), false, 'coverage.include 不得含 e2e');
    // exclude 只允许 node_modules / dist / e2e / 测试文件，不得新增 src 下业务目录或文件
    const entries = [...exclude.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.ok(entries.length > 0, 'coverage.exclude 应可解析');
    for (const entry of entries) {
      assert.match(
        entry,
        /^\*\*\/(?:node_modules|dist|e2e)\/\*\*$|^\*\*\/\*\.\{test,spec\}\.\{ts,js\}$/,
        `coverage.exclude 出现非常规项：${entry}`,
      );
    }
  });
});
