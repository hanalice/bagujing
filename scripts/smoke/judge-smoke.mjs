/**
 * @file judge-smoke.mjs
 * @description 真实冒烟结果判定（纯函数，无 IO，便于 node:test 直接覆盖）。
 * 契约：Playwright 退出码为 0、至少 1 条通过、无失败 → PASS；其余一律 FAIL。
 * 手动 / 部署前运行不做 SKIP：浏览器缺失应直接失败并修环境，而不是静默放行。
 */

/** 去掉 ANSI 终端控制序列，避免颜色码干扰计数匹配。 */
function stripAnsi(str) {
  return (str || '').replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '');
}

/**
 * 根据 Playwright 退出码与输出文本给出冒烟结论。
 * @param {{ exitCode: number, output: string }} input
 * @returns {{ status: 'PASS'|'FAIL', pass: number, fail: number, reason: string }}
 */
export function judgeSmokeRun({ exitCode, output }) {
  const clean = stripAnsi(output);
  const passMatch = clean.match(/(\d+)\s+passed\s+\(/i);
  const failMatch = clean.match(/(\d+)\s+failed/i);
  const pass = passMatch ? parseInt(passMatch[1], 10) : 0;
  const fail = failMatch ? parseInt(failMatch[1], 10) : 0;

  if (exitCode !== 0) return { status: 'FAIL', pass, fail, reason: 'nonzero_exit' };
  if (fail > 0) return { status: 'FAIL', pass, fail, reason: 'failed_tests' };
  if (pass === 0) return { status: 'FAIL', pass, fail, reason: 'no_tests_passed' };
  return { status: 'PASS', pass, fail, reason: 'ok' };
}
