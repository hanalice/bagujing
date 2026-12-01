/**
 * 校验 PR 正文的 Test plan：必须有已勾选的条目，且不能留下未执行的空勾。
 * 只读 `## Test plan` 到下一个二级标题之间的内容。
 * 用法：node scripts/check-pr-test-plan.js [正文文件]
 * 未给文件时读环境变量 PR_BODY。
 */
import fs from 'node:fs';

/**
 * 取出 Test plan 小节的行。没有该标题时返回 null。
 * @param {string} body
 * @returns {string[] | null}
 */
export function extractTestPlanLines(body) {
  const lines = String(body).replace(/\r\n/g, '\n').split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^##\s+Test plan\s*$/i.test(lines[i])) start = i;
  }
  if (start < 0) return null;
  const section = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    section.push(lines[i]);
  }
  return section;
}

/**
 * @param {string} body
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function checkTestPlan(body) {
  const errors = [];
  const section = extractTestPlanLines(body);
  if (!section) {
    errors.push('PR 正文缺少「## Test plan」小节');
    return { ok: false, errors };
  }
  const items = [];
  for (const line of section) {
    const matched = line.match(/^- \[([ xX])\]\s*(.*)$/);
    if (!matched) continue;
    items.push({ checked: matched[1].toLowerCase() === 'x', text: matched[2].trim() });
  }
  if (items.length === 0) {
    errors.push('Test plan 没有任何「- [x]」或「- [ ]」条目');
  }
  for (const item of items) {
    if (!item.checked) errors.push(`Test plan 仍有未执行的空勾：${item.text || '（无文字）'}`);
    else if (!item.text) errors.push('Test plan 有已勾选但没有说明的空条目');
  }
  return { ok: errors.length === 0, errors };
}

function main() {
  const file = process.argv[2];
  const body = file ? fs.readFileSync(file, 'utf8') : process.env.PR_BODY;
  if (body == null || body === '') {
    console.error('未提供 PR 正文（文件参数或 PR_BODY）');
    process.exit(1);
  }
  const result = checkTestPlan(body);
  if (!result.ok) {
    for (const error of result.errors) console.error(`❌ ${error}`);
    process.exit(1);
  }
  console.log('✅ Test plan 条目均已勾选');
}

if (process.argv[1] && process.argv[1].endsWith('check-pr-test-plan.js')) main();
