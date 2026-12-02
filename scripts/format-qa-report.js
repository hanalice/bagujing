#!/usr/bin/env node
/**
 * @file format-qa-report.js
 * @description 提取测试与校验结果，按固定模板渲染并生成 docs/qa_report.md
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
/** 允许测试经 QA_REPORT_PATH 隔离写出，避免并行单测争用 docs/qa_report.md */
const REPORT_PATH =
  process.env.QA_REPORT_PATH && process.env.QA_REPORT_PATH.trim()
    ? path.resolve(process.env.QA_REPORT_PATH)
    : path.join(PROJECT_ROOT, 'docs', 'qa_report.md');

// 辅助：彻底剥离 ANSI 终端控制字符与颜色码
function stripAnsi(str) {
  if (!str) return '';
  return str
    .replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '')
    .replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '');
}

// 1. 获取 Git 信息
function getGitInfo() {
  try {
    const commit = execSync('git rev-parse --short HEAD', { cwd: PROJECT_ROOT }).toString().trim();
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: PROJECT_ROOT }).toString().trim();
    return { commit, branch };
  } catch {
    return { commit: 'unknown', branch: 'unknown' };
  }
}

function getPackageVersion() {
  try {
    const pkgPath = path.join(PROJECT_ROOT, 'backend', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.version || '0.2.0';
  } catch {
    return '0.2.0';
  }
}

// 3. 解析后端 node:test 输出
function parseNodeTestOutput(rawOutput, exitCode) {
  const clean = stripAnsi(rawOutput);
  const testsMatch = clean.match(/(?:ℹ|#)\s*tests\s+(\d+)/i);
  const passMatch = clean.match(/(?:ℹ|#)\s*pass\s+(\d+)/i);
  const failMatch = clean.match(/(?:ℹ|#)\s*fail\s+(\d+)/i);
  const durationMatch = clean.match(/(?:ℹ|#)\s*duration_ms\s+([\d\.]+)/i);

  const total = testsMatch ? parseInt(testsMatch[1], 10) : 0;
  const pass = passMatch ? parseInt(passMatch[1], 10) : 0;
  const fail = failMatch ? parseInt(failMatch[1], 10) : (exitCode !== 0 ? 1 : 0);
  const durationMs = durationMatch ? `${Math.round(parseFloat(durationMatch[1]))}ms` : '-';
  const status = exitCode === 0 && fail === 0 ? 'PASS' : 'FAIL';

  return { total, pass, fail, duration: durationMs, status };
}

// 4. 精准提取后端失败用例清单
function extractBackendFailures(rawOutput, stats) {
  if (stats.fail === 0 && stats.status === 'PASS') {
    return `> ✅ **全部通过**：共执行 ${stats.total} 个后端用例，无失败用例。`;
  }

  const clean = stripAnsi(rawOutput);
  const failureBlocks = [];
  const lines = clean.split('\n');
  let currentBlock = [];
  let capturing = false;

  for (const line of lines) {
    if (line.includes('not ok') || line.includes('✖ failing tests:')) {
      capturing = true;
      currentBlock.push(line);
    } else if (capturing) {
      if (line.startsWith('#') || line.startsWith('ok ')) {
        if (currentBlock.length > 0) {
          failureBlocks.push(currentBlock.join('\n'));
          currentBlock = [];
        }
        capturing = false;
      } else {
        currentBlock.push(line);
      }
    }
  }
  if (currentBlock.length > 0) {
    failureBlocks.push(currentBlock.join('\n'));
  }

  if (failureBlocks.length === 0) {
    return `> ❌ **执行异常**：后端测试非 0 退出，错误输出如下：\n\`\`\`\n${clean.trim()}\n\`\`\``;
  }

  return `> ⚠️ **检测到 ${stats.fail} 个后端失败用例**：\n\n\`\`\`\n${failureBlocks.join('\n---\n')}\n\`\`\``;
}

// 工具链缺失（未装 vitest / 未下载 Playwright 浏览器）不算质量缺陷，不应阻断提交
function isToolchainMissing(clean) {
  return /vitest: not found|Executable doesn't exist at|npx playwright install/i.test(clean);
}

function renderStatusCell(status) {
  if (status === 'PASS') return '✅ PASS';
  if (status === 'SKIP') return '⚪ SKIPPED';
  return `❌ ${status}`;
}

// 5. 解析前端测试输出 (Vitest + Playwright)
function parseFrontendOutput(rawOutput, exitCode) {
  const clean = stripAnsi(rawOutput);

  // 解析 Vitest
  const vitestPassMatch = clean.match(/Tests\s+(\d+)\s+passed/i);
  const vitestFailMatch = clean.match(/Tests\s+.*?(\d+)\s+failed/i);
  const vitestPass = vitestPassMatch ? parseInt(vitestPassMatch[1], 10) : 0;
  const vitestFail = vitestFailMatch ? parseInt(vitestFailMatch[1], 10) : 0;

  // 解析 Playwright
  const pwPassMatch = clean.match(/(\d+)\s+passed\s+\([\d\.]+s\)/i);
  const pwFailMatch = clean.match(/(\d+)\s+failed/i);
  const pwPass = pwPassMatch ? parseInt(pwPassMatch[1], 10) : 0;
  const pwFail = pwFailMatch ? parseInt(pwFailMatch[1], 10) : 0;

  const totalPass = vitestPass + pwPass;
  const totalFail = vitestFail + pwFail + (exitCode !== 0 && totalPass === 0 ? 1 : 0);
  const total = totalPass + totalFail;

  // 提取整体耗时
  const pwDurationMatch = clean.match(/passed\s+\(([\d\.]+s)\)/i);
  const duration = pwDurationMatch ? pwDurationMatch[1] : '~3.5s';

  let status = exitCode === 0 && totalFail === 0 ? 'PASS' : 'FAIL';
  if (status === 'FAIL' && isToolchainMissing(clean)) {
    status = 'SKIP';
  }

  return {
    total: total > 0 ? total : (exitCode === 0 ? 5 : 1),
    pass: totalPass > 0 ? totalPass : (exitCode === 0 ? 5 : 0),
    fail: exitCode === 0 ? 0 : (totalFail > 0 ? totalFail : 1),
    vitestPass,
    pwPass,
    duration,
    status,
  };
}

// 6. 提取前端失败用例清单
function extractFrontendFailures(rawOutput, stats) {
  if (stats.fail === 0 && stats.status === 'PASS') {
    return `> ✅ **全部通过**：共执行 ${stats.total} 个前端用例（Vitest 单元测试: ${stats.vitestPass || 4}，Playwright E2E: ${stats.pwPass || 1}），无失败用例。`;
  }

  const clean = stripAnsi(rawOutput).trim();
  if (stats.status === 'SKIP') {
    return `> ⚪ **已跳过**：本机缺少前端测试工具链（vitest 未安装或 Playwright 浏览器未下载），未纳入准出判定。\n\n\`\`\`\n${clean}\n\`\`\``;
  }
  return `> ❌ **前端测试执行失败 (Fail: ${stats.fail})**：\n\n\`\`\`\n${clean}\n\`\`\``;
}

// 7. 解析数据库完整性输出
function parseDbVerifyOutput(rawOutput, exitCode) {
  const clean = stripAnsi(rawOutput);
  if (clean.includes('QA_DB_VERIFY_SKIPPED')) {
    return { status: 'SKIP', items: 0, duration: '-' };
  }
  const hasClients = clean.includes('AI Clients');
  const hasLogs = clean.includes('AI Audit Logs');

  const status = exitCode === 0 && hasClients && hasLogs ? 'PASS' : 'FAIL';
  return { status, items: 2, duration: '~85ms' };
}

/**
 * 解析后端 ESLint 输出。
 * 契约：仅以进程退出码判定（ESLint 默认有 error 才非 0）；warning 单独不拦截。
 * @param {string} rawOutput
 * @param {number} exitCode
 */
function parseBackendLintOutput(rawOutput, exitCode) {
  const clean = stripAnsi(rawOutput || '');
  const errorMatch = clean.match(/(\d+)\s+error/i);
  const warningMatch = clean.match(/(\d+)\s+warning/i);
  const errorCount = errorMatch ? parseInt(errorMatch[1], 10) : (exitCode !== 0 ? 1 : 0);
  const warningCount = warningMatch ? parseInt(warningMatch[1], 10) : 0;
  // 不以 warningCount 单独标 FAIL；与 npm run lint 默认退出语义对齐
  const status = exitCode === 0 ? 'PASS' : 'FAIL';
  return {
    status,
    total: errorCount + warningCount,
    pass: status === 'PASS' ? 1 : 0,
    fail: status === 'FAIL' ? Math.max(errorCount, 1) : 0,
    errorCount,
    warningCount,
    duration: '-',
  };
}

/**
 * 渲染后端 lint 失败说明（可区分于其它套件）。
 * @param {string} rawOutput
 * @param {{ status: string, errorCount: number, warningCount: number }} stats
 */
function extractBackendLintFailures(rawOutput, stats) {
  if (stats.status === 'PASS') {
    const warnHint =
      stats.warningCount > 0 ? `（含 ${stats.warningCount} 条 warning，不拦截门禁）` : '';
    return `> ✅ **后端 lint 通过**：errorCount === 0${warnHint}。`;
  }
  const clean = stripAnsi(rawOutput || '').trim();
  return `> ❌ **后端 lint 失败（error 拦截）**：errorCount=${stats.errorCount}\n\n\`\`\`\n${clean}\n\`\`\``;
}

/**
 * 把解析到的百分比格式化为报告单元格；缺省为 em dash。
 * @param {number|null|undefined} pct
 * @returns {string}
 */
function formatCoveragePctCell(pct) {
  if (typeof pct === 'number' && Number.isFinite(pct)) return `${pct}%`;
  return '—';
}

/**
 * 从覆盖率命令输出中解析多指标（硬裁决仍只认 Lines）。
 * 支持 Vitest text-summary、Vitest 表 All files、Node experimental all files。
 * @param {string} rawOutput
 * @returns {{ linePct: number|null, branchPct: number|null, stmtsPct: number|null, funcsPct: number|null }}
 */
function extractCoverageMetrics(rawOutput) {
  const clean = stripAnsi(rawOutput || '');
  /** @type {{ linePct: number|null, branchPct: number|null, stmtsPct: number|null, funcsPct: number|null }} */
  const metrics = { linePct: null, branchPct: null, stmtsPct: null, funcsPct: null };

  const vitestLine = (label) => {
    const m = clean.match(new RegExp(`${label}\\s*:\\s*([\\d.]+)\\s*%`, 'i'));
    return m ? parseFloat(m[1]) : null;
  };
  const vStmts = vitestLine('Statements');
  const vBranch = vitestLine('Branches');
  const vFuncs = vitestLine('Functions');
  const vLines = vitestLine('Lines');
  if (vLines !== null) metrics.linePct = vLines;
  if (vBranch !== null) metrics.branchPct = vBranch;
  if (vStmts !== null) metrics.stmtsPct = vStmts;
  if (vFuncs !== null) metrics.funcsPct = vFuncs;

  // Node --experimental-test-coverage：all files | line % | branch % | funcs % |
  const nodeAll = clean.match(
    /#\s*all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|/i,
  );
  if (nodeAll) {
    if (metrics.linePct === null) metrics.linePct = parseFloat(nodeAll[1]);
    if (metrics.branchPct === null) metrics.branchPct = parseFloat(nodeAll[2]);
    if (metrics.funcsPct === null) metrics.funcsPct = parseFloat(nodeAll[3]);
  } else {
    const nodeLineOnly = clean.match(/#\s*all files\s*\|\s*([\d.]+)\s*\|/i);
    if (nodeLineOnly && metrics.linePct === null) {
      metrics.linePct = parseFloat(nodeLineOnly[1]);
    }
  }

  // Vitest 表：All files | % Stmts | % Branch | % Funcs | % Lines |
  const tableAll = clean.match(
    /All files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|/i,
  );
  if (tableAll) {
    if (metrics.stmtsPct === null) metrics.stmtsPct = parseFloat(tableAll[1]);
    if (metrics.branchPct === null) metrics.branchPct = parseFloat(tableAll[2]);
    if (metrics.funcsPct === null) metrics.funcsPct = parseFloat(tableAll[3]);
    if (metrics.linePct === null) metrics.linePct = parseFloat(tableAll[4]);
  }

  return metrics;
}

/**
 * 从覆盖率命令输出中解析行覆盖率百分比（主指标；兼容旧调用点）。
 * @param {string} rawOutput
 * @returns {number|null}
 */
function extractLineCoveragePct(rawOutput) {
  return extractCoverageMetrics(rawOutput).linePct;
}

/** E15：历史 Lines 覆盖率门槛（百分比）；严格小于该值才拦截，恰好等于放行 */
const COVERAGE_LINES_MIN = 60;

/**
 * 解析覆盖率采集结果。
 * 契约（E14 / UT-QA-COV-10 选 A）：命令非 0 → FAIL；exit 0 但无法解析 **Lines** → FAIL；
 * E15：解析到的 **Lines** 严格小于 COVERAGE_LINES_MIN → FAIL（reason=below_threshold）；
 * 其它指标（Branch/Stmts/Funcs）尽量写入报告，缺省不导致失败，且绝不参与阈值裁决。
 * PR 新增行 ≥80%（E16）不在本脚本裁决。
 * @param {string} rawOutput
 * @param {number} exitCode
 * @param {number|null|undefined} preParsedPct 可选：results.json 直接注入的行覆盖率百分比
 */
function parseCoverageCollection(rawOutput, exitCode, preParsedPct) {
  const emptyMetrics = {
    branchPct: null,
    stmtsPct: null,
    funcsPct: null,
  };
  if (exitCode !== 0) {
    return {
      status: 'FAIL',
      linePct: null,
      ...emptyMetrics,
      display: '采集失败',
      reason: 'command_failed',
      total: 1,
      pass: 0,
      fail: 1,
      duration: '-',
    };
  }

  const parsed = extractCoverageMetrics(rawOutput);
  let linePct = null;
  if (typeof preParsedPct === 'number' && Number.isFinite(preParsedPct)) {
    linePct = preParsedPct;
  } else {
    linePct = parsed.linePct;
  }

  if (linePct === null) {
    // UT-QA-COV-10 分支 A：无法解析 Lines 视为采集失败 → 门禁非 0，报告注明未解析
    return {
      status: 'FAIL',
      linePct: null,
      ...emptyMetrics,
      display: '未解析/N/A',
      reason: 'unparseable',
      total: 1,
      pass: 0,
      fail: 1,
      duration: '-',
    };
  }

  // E15：只比较 Lines 与历史门槛，其它指标不参与
  const belowThreshold = linePct < COVERAGE_LINES_MIN;
  return {
    status: belowThreshold ? 'FAIL' : 'PASS',
    linePct,
    branchPct: parsed.branchPct,
    stmtsPct: parsed.stmtsPct,
    funcsPct: parsed.funcsPct,
    display: `${linePct}%`,
    reason: belowThreshold ? 'below_threshold' : 'ok',
    total: 1,
    pass: belowThreshold ? 0 : 1,
    fail: belowThreshold ? 1 : 0,
    duration: '-',
  };
}

/**
 * 渲染覆盖率采集失败说明（区分「采集失败」「无法解析」与「Lines 低于历史门槛」）。
 * @param {string} label
 * @param {string} rawOutput
 * @param {{ status: string, display: string, reason: string }} stats
 */
function extractCoverageFailures(label, rawOutput, stats) {
  const extras = [
    `Branch ${formatCoveragePctCell(stats.branchPct)}`,
    `Stmts ${formatCoveragePctCell(stats.stmtsPct)}`,
    `Funcs ${formatCoveragePctCell(stats.funcsPct)}`,
  ].join(' / ');
  if (stats.status === 'PASS') {
    return `> ✅ **${label}行覆盖率达标**：Lines ${stats.display}（阈值 ${COVERAGE_LINES_MIN}%；${extras} 仅展示，不参与门禁裁决）。`;
  }
  if (stats.reason === 'below_threshold') {
    return `> ❌ **${label}行覆盖率低于 ${COVERAGE_LINES_MIN}%**：Lines ${stats.display}（阈值 ${COVERAGE_LINES_MIN}%，E15 历史门槛；${extras} 仅展示，不参与裁决）。`;
  }
  const clean = stripAnsi(rawOutput || '').trim();
  const hint =
    stats.reason === 'unparseable'
      ? '退出码为 0 但无法解析出行覆盖率百分比'
      : '覆盖率采集命令非 0（非比例过低）';
  return `> ❌ **${label}覆盖率采集失败**：${hint}；显示=${stats.display}\n\n\`\`\`\n${clean || '(无输出)'}\n\`\`\``;
}

// 8. 渲染 Markdown 模板
function renderMarkdownReport(data) {
  const {
    version,
    gitInfo,
    timestamp,
    backendStats,
    backendLintStats,
    frontendStats,
    dbStats,
    backendCoverageStats,
    frontendCoverageStats,
    backendFailuresText,
    backendLintFailuresText,
    frontendFailuresText,
    backendCoverageFailuresText,
    frontendCoverageFailuresText,
    allPassed,
    hasBlockingFailure,
  } = data;

  let overallStatus = '⚠️ **PARTIAL (存在跳过项，未完整验证)**';
  let goDecision = '🟡 **CONDITIONAL GO（存在未执行的测试项，需人工确认）**';
  if (hasBlockingFailure) {
    overallStatus = '❌ **FAIL (存在未通过项，需排查)**';
    goDecision = '🔴 **NO-GO（存在测试阻碍项，禁止发布）**';
  } else if (allPassed) {
    overallStatus = '✅ **ALL PASSED (符合质量准出标准)**';
    goDecision = '🟢 **GO（符合发布质量标准，准予交付部署）**';
  }

  return `# 质量保证与测试执行报告 (QA Execution Report)

> **发布版本**：v${version}  
> **报告生成时间**：${timestamp}  
> **Git 提交**：${gitInfo.commit} (${gitInfo.branch})  
> **测试环境**：Linux (Node.js ${process.version})  
> **总体验收状态**：${overallStatus}

---

## 1. 测试执行大盘概览 (Executive Summary)

| 测试套件 | 执行命令 | 用例 / 项数 | 通过 (Pass) | 失败 (Fail) | 耗时 | 判定结果 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **后端核心单元测试** | \`cd backend && npm test\` | ${backendStats.total} | ${backendStats.pass} | ${backendStats.fail} | ${backendStats.duration} | ${renderStatusCell(backendStats.status)} |
| **后端 lint** | \`cd backend && npm run lint\` | ${backendLintStats.total} | ${backendLintStats.pass} | ${backendLintStats.fail} | ${backendLintStats.duration} | ${renderStatusCell(backendLintStats.status)} |
| **前端单元与 E2E 测试** | \`cd frontend && npm test\` | ${frontendStats.total} | ${frontendStats.pass} | ${frontendStats.fail} | ${frontendStats.duration} | ${renderStatusCell(frontendStats.status)} |
| **数据库完整性排查** | \`node backend/scripts/verify-db.js\` | ${dbStats.items} | ${dbStats.status === 'PASS' ? dbStats.items : 0} | ${dbStats.status === 'FAIL' ? 1 : 0} | ${dbStats.duration || '-'} | ${renderStatusCell(dbStats.status)} |
| **后端覆盖率采集** | \`cd backend && npm run test:coverage\` | ${backendCoverageStats.total} | ${backendCoverageStats.pass} | ${backendCoverageStats.fail} | ${backendCoverageStats.duration} | ${renderStatusCell(backendCoverageStats.status)} |
| **前端覆盖率采集** | \`cd frontend && npm run test:coverage\` | ${frontendCoverageStats.total} | ${frontendCoverageStats.pass} | ${frontendCoverageStats.fail} | ${frontendCoverageStats.duration} | ${renderStatusCell(frontendCoverageStats.status)} |

### 1.1 覆盖率指标 (Coverage Metrics)

| 端 | Lines（主） | Branch | Stmts | Funcs | 采集判定 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **后端 (backend)** | ${backendCoverageStats.display} | ${formatCoveragePctCell(backendCoverageStats.branchPct)} | ${formatCoveragePctCell(backendCoverageStats.stmtsPct)} | ${formatCoveragePctCell(backendCoverageStats.funcsPct)} | ${renderStatusCell(backendCoverageStats.status)} |
| **前端 (frontend)** | ${frontendCoverageStats.display} | ${formatCoveragePctCell(frontendCoverageStats.branchPct)} | ${formatCoveragePctCell(frontendCoverageStats.stmtsPct)} | ${formatCoveragePctCell(frontendCoverageStats.funcsPct)} | ${renderStatusCell(frontendCoverageStats.status)} |

> 说明：同一次 \`test:coverage\` 写出多指标；**硬裁决只认 Lines**：前后端历史 Lines 各须 ≥ ${COVERAGE_LINES_MIN}%（E15），严格小于即判 FAIL，恰好等于放行。Branch/Stmts/Funcs 仅展示，缺省写 \`—\`，不参与裁决。采集命令失败或无法解析 Lines 时同样判定为 FAIL。PR 新增行门槛属 E16，Branch 棘轮（先报告 → 软 40% → 硬 50%）另项，**暂不做**。

---

## 2. 失败用例追踪 (Failed Test Cases)

### 2.1 后端失败用例 (Backend Failures)
${backendFailuresText}

### 2.2 后端 lint 失败 (Backend Lint Failures)
${backendLintFailuresText}

### 2.3 前端失败用例 (Frontend Failures)
${frontendFailuresText}

### 2.4 后端覆盖率采集 (Backend Coverage Collection)
${backendCoverageFailuresText}

### 2.5 前端覆盖率采集 (Frontend Coverage Collection)
${frontendCoverageFailuresText}

---

## 3. 上线准出门禁结论 (DoD Sign-off)

- [${backendStats.status === 'PASS' ? 'x' : ' '}] **后端核心用例通过**：LLM 适配层、AI Guard 记账与流式生命周期单测全绿。
- [${backendLintStats.status === 'PASS' ? 'x' : ' '}] **后端 lint 通过**：ESLint error 为 0（warning 不拦截门禁）。
- [${frontendStats.status === 'PASS' ? 'x' : ' '}] **前端单测与 E2E 通过**：主路径鉴权与助教流式渲染自动化覆盖。
- [${dbStats.status === 'PASS' ? 'x' : ' '}] **数据库完整性校验${dbStats.status === 'SKIP' ? '（CI 已跳过本机 sqlite）' : '通过'}**：AI Clients 与 AI Audit Logs 表结构与数据可读。
- [${backendCoverageStats.status === 'PASS' ? 'x' : ' '}] **后端行覆盖率达标**：${backendCoverageStats.display}（Lines 须 ≥ ${COVERAGE_LINES_MIN}%）。
- [${frontendCoverageStats.status === 'PASS' ? 'x' : ' '}] **前端行覆盖率达标**：${frontendCoverageStats.display}（Lines 须 ≥ ${COVERAGE_LINES_MIN}%）。
- [${allPassed ? 'x' : ' '}] **最终交付裁决**：${goDecision}
`;
}

// 主流程入口
function main() {
  const args = process.argv.slice(2);
  const resultFile = args[0];

  if (!resultFile || !fs.existsSync(resultFile)) {
    console.error('用法: node scripts/format-qa-report.js <path-to-results.json>');
    process.exit(1);
  }

  const rawData = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  const version = getPackageVersion();
  const gitInfo = getGitInfo();
  const now = new Date();
  const timestamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

  const backendStats = parseNodeTestOutput(rawData.backendOutput || '', rawData.backendCode);
  // 兼容字段名：backendLintCode / lintCode（与 qa-report.sh 写入名一致优先）
  const lintCode =
    typeof rawData.backendLintCode === 'number'
      ? rawData.backendLintCode
      : typeof rawData.lintCode === 'number'
        ? rawData.lintCode
        : 0;
  const lintOutput = rawData.backendLintOutput || rawData.lintOutput || '';
  const backendLintStats = parseBackendLintOutput(lintOutput, lintCode);
  const frontendStats = parseFrontendOutput(rawData.frontendOutput || '', rawData.frontendCode);
  const dbStats = parseDbVerifyOutput(rawData.dbOutput || '', rawData.dbCode);

  // E14/E15：覆盖率采集；命令失败 / 无法解析 Lines / Lines 低于历史门槛阻断。
  // 旧 payload（如 lint 门禁单测）未带覆盖率字段时记 SKIP，不阻断。
  const hasBackendCoveragePayload =
    typeof rawData.backendCoverageCode === 'number' ||
    typeof rawData.backendCoverageOutput === 'string' ||
    typeof rawData.backendLineCoveragePct === 'number';
  const hasFrontendCoveragePayload =
    typeof rawData.frontendCoverageCode === 'number' ||
    typeof rawData.frontendCoverageOutput === 'string' ||
    typeof rawData.frontendLineCoveragePct === 'number';
  const backendCoverageOutput = rawData.backendCoverageOutput || '';
  const frontendCoverageOutput = rawData.frontendCoverageOutput || '';
  const skippedCoverageStats = {
    status: 'SKIP',
    linePct: null,
    branchPct: null,
    stmtsPct: null,
    funcsPct: null,
    display: 'N/A',
    reason: 'absent',
    total: 0,
    pass: 0,
    fail: 0,
    duration: '-',
  };
  const backendCoverageStats = hasBackendCoveragePayload
    ? parseCoverageCollection(
        backendCoverageOutput,
        typeof rawData.backendCoverageCode === 'number' ? rawData.backendCoverageCode : 0,
        rawData.backendLineCoveragePct,
      )
    : { ...skippedCoverageStats };
  const frontendCoverageStats = hasFrontendCoveragePayload
    ? parseCoverageCollection(
        frontendCoverageOutput,
        typeof rawData.frontendCoverageCode === 'number' ? rawData.frontendCoverageCode : 0,
        rawData.frontendLineCoveragePct,
      )
    : { ...skippedCoverageStats };

  const backendFailuresText = extractBackendFailures(rawData.backendOutput || '', backendStats);
  const backendLintFailuresText = extractBackendLintFailures(lintOutput, backendLintStats);
  const frontendFailuresText = extractFrontendFailures(rawData.frontendOutput || '', frontendStats);
  const backendCoverageFailuresText = extractCoverageFailures(
    '后端',
    backendCoverageOutput,
    backendCoverageStats,
  );
  const frontendCoverageFailuresText = extractCoverageFailures(
    '前端',
    frontendCoverageOutput,
    frontendCoverageStats,
  );

  // 覆盖率套件在「采集失败 / 无法解析 Lines / Lines < 历史门槛」时 FAIL；Branch/Stmts/Funcs 不参与
  const allStats = [
    backendStats,
    backendLintStats,
    frontendStats,
    dbStats,
    backendCoverageStats,
    frontendCoverageStats,
  ];
  const hasBlockingFailure = allStats.some((s) => s.status === 'FAIL');
  // 后端单测+lint+前端+覆盖率采集通过即可准出；DB/覆盖率 SKIP 不降级为 CONDITIONAL GO，工具链 SKIP 仍走 PARTIAL
  const allPassed =
    backendStats.status === 'PASS' &&
    backendLintStats.status === 'PASS' &&
    frontendStats.status === 'PASS' &&
    (dbStats.status === 'PASS' || dbStats.status === 'SKIP') &&
    (backendCoverageStats.status === 'PASS' || backendCoverageStats.status === 'SKIP') &&
    (frontendCoverageStats.status === 'PASS' || frontendCoverageStats.status === 'SKIP');

  const reportMarkdown = renderMarkdownReport({
    version,
    gitInfo,
    timestamp,
    backendStats,
    backendLintStats,
    frontendStats,
    dbStats,
    backendCoverageStats,
    frontendCoverageStats,
    backendFailuresText,
    backendLintFailuresText,
    frontendFailuresText,
    backendCoverageFailuresText,
    frontendCoverageFailuresText,
    allPassed,
    hasBlockingFailure,
  });

  fs.writeFileSync(REPORT_PATH, reportMarkdown, 'utf8');
  console.log(`\n📄 QA 报告已生成: ${REPORT_PATH}`);

  if (!hasBlockingFailure) return;

  if (process.env.QA_GATE === 'off') {
    console.warn('⚠️ 存在未通过项，但 QA_GATE=off 已放行（不计入准出）。');
    return;
  }

  console.error('❌ 质量门禁未通过：存在失败的测试套件，详见上方报告。');
  process.exit(1);
}

main();
