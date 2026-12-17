/**
 * 运维工具回归：发版脚本、日修与 CI 配置的离线夹具。
 * 不进入 backend/frontend 的 npm test，也不计入产品覆盖率。
 * 用例 ID 与 docs/ops-test-cases.md 对齐。
 * 不覆盖：依赖升级（proxy-addr 2.0.8）、日修 prompt 文案。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { decide } from '../../scripts/automation/process-decide.js';
import { analyzePipelineLogs } from '../../scripts/automation/process-log-parse.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DEPLOY_ECS = path.join(ROOT, 'scripts/deploy-ecs.sh');
const DEPLOY_YML = path.join(ROOT, '.github/workflows/deploy.yml');
const CRON = path.join(ROOT, 'scripts/automation/daily-fix-cron.sh');
const DAILY_FIX = path.join(ROOT, 'scripts/automation/daily-fix.sh');
const RUN_RECORD = path.join(ROOT, 'scripts/automation/lib/run-record.sh');
const BACKLOG_QUEUE = path.join(ROOT, 'scripts/automation/lib/backlog-queue.sh');
const GIT_SANDBOX = path.join(ROOT, 'scripts/automation/lib/git-sandbox.sh');
const CHECK_COMMIT = path.join(ROOT, 'scripts/check-commit-msg.sh');
const QA_YML = path.join(ROOT, '.github/workflows/qa.yml');
const VITEST_CONFIG = path.join(ROOT, 'frontend/vitest.config.ts');
const FORMAT_QA = path.join(ROOT, 'scripts/format-qa-report.js');
const PLAYWRIGHT = path.join(ROOT, 'frontend/playwright.config.ts');
const PROCESS_BACKLOG = path.join(ROOT, 'docs/process-backlog.md');

/**
 * 切出顶层 bash 函数。函数体内的 ${} 在同一行，结束花括号单独成行。
 * @param {string} source
 * @param {string} name
 * @returns {string}
 */
function extractBashFunction(source, name) {
  const matched = source.match(new RegExp(`${name}\\(\\) \\{[\\s\\S]*?\\n\\}`));
  if (!matched) {
    throw new Error(`脚本里找不到函数 ${name}`);
  }
  return matched[0];
}

/**
 * 用脚本里的占位符正则对一份 env 文本做 grep -E。
 * @param {string} pattern
 * @param {string} content
 * @returns {number}
 */
function grepEnv(pattern, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-env-'));
  const file = path.join(dir, '.env.production');
  fs.writeFileSync(file, content, 'utf8');
  const run = spawnSync('grep', ['-E', '-q', pattern, file], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  return run.status ?? 1;
}

/**
 * 在临时 git 仓库里调用 cron 脚本中的 resolve_failed_task_id。
 * @param {{ branch: string, marker?: string, frozen?: string }} opts
 * @returns {string}
 */
function resolveFailedTaskId(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-task-'));
  fs.mkdirSync(path.join(dir, 'logs'));
  if (opts.marker) {
    fs.writeFileSync(path.join(dir, 'logs/.last-daily-fix-task'), opts.marker, 'utf8');
  }
  const init = spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  fs.writeFileSync(path.join(dir, 'README'), 'x\n', 'utf8');
  spawnSync('git', ['add', 'README'], { cwd: dir });
  const commit = spawnSync('git', [
    '-c', 'commit.gpgsign=false',
    '-c', 'user.name=ops-test',
    '-c', 'user.email=ops-test@example.com',
    'commit', '-q', '-m', 'init',
  ], { cwd: dir, encoding: 'utf8' });
  assert.equal(commit.status, 0, commit.stderr);
  if (opts.branch !== 'main') {
    const checkout = spawnSync('git', ['checkout', '-q', '-b', opts.branch], { cwd: dir, encoding: 'utf8' });
    assert.equal(checkout.status, 0, checkout.stderr);
  }
  const fn = extractBashFunction(fs.readFileSync(CRON, 'utf8'), 'resolve_failed_task_id');
  const run = spawnSync('bash', ['-c', `
    set -euo pipefail
    PROJECT_ROOT="$1"
    SPLIT_PRIMARY_AUTO="$2"
    ${fn}
    resolve_failed_task_id
  `, 'bash', dir, opts.frozen ?? ''], { cwd: dir, encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(run.status, 0, run.stderr);
  return (run.stdout || '').trim();
}

describe('运维工具回归（docs/ops-test-cases.md）', () => {
  it('OPS-01: fix(deploy): 修正 .env.production 占位符检查误判注释行', () => {
    const src = fs.readFileSync(DEPLOY_ECS, 'utf8');
    const matched = src.match(/grep -Eq '([^']*CHANGE_ME_[^']*)'/);
    assert.ok(matched, 'deploy-ecs.sh 须用 grep -Eq 只匹配赋值行里的占位符');
    assert.doesNotMatch(src, /grep -q 'CHANGE_ME_'/);
    const pattern = matched[1];
    assert.equal(
      grepEnv(pattern, '# 填写完成后请确保所有 CHANGE_ME_* 占位符均已替换！\nJWT_SECRET=real-value\n'),
      1,
    );
    assert.equal(grepEnv(pattern, 'JWT_SECRET=CHANGE_ME_JWT_SECRET\n'), 0);
    assert.equal(grepEnv(pattern, 'export OPENAI_API_KEY="CHANGE_ME_OPENAI_API_KEY"\n'), 0);
    assert.equal(grepEnv(pattern, 'AI_CLIENT_CREDENTIALS=web:CHANGE_ME_CLIENT_SECRET\n'), 0);
  });

  it('OPS-02: fix(deploy): 发布构建注入 VITE_RUM_ENDPOINT', () => {
    const yml = fs.readFileSync(DEPLOY_YML, 'utf8');
    const buildAt = yml.indexOf('npm run build');
    assert.ok(buildAt > 0, 'deploy.yml 须有前端构建步骤');
    const step = yml.slice(Math.max(0, buildAt - 800), buildAt);
    assert.match(step, /VITE_RUM_ENDPOINT:\s*\$\{\{\s*secrets\.VITE_RUM_ENDPOINT\s*\}\}/);
  });

  it('OPS-03: fix(automation): 队列表收回不直推 main', () => {
    const cron = fs.readFileSync(CRON, 'utf8');
    assert.doesNotMatch(cron, /git push origin main/);
    assert.match(cron, /队列表收回已提交在本地 main，将随下一条日修 PR 进入 origin。/);
  });

  it('OPS-04: fix(workflow): 归类并记账 agent_unavailable 供飞轮计数', () => {
    const classified = spawnSync('bash', ['-c', `
      set -euo pipefail
      AUTOMATION_NOTIFY_DISABLE=1
      PROJECT_ROOT="$1"
      source "$2"
      automation_classify_message 'Error: [unavailable]'
    `, 'bash', ROOT, RUN_RECORD], { encoding: 'utf8' });
    assert.equal(classified.status, 0, classified.stderr);
    assert.equal(classified.stdout.trim(), 'agent_unavailable');

    const decided = decide({
      runsText: JSON.stringify({
        ts: '2026-11-23T00:00:00.000Z',
        kind: 'daily-fix',
        taskId: 'S1',
        stage: 'agent',
        reason: 'agent_unavailable',
        exitCode: 1,
      }),
      backlog: fs.readFileSync(PROCESS_BACKLOG, 'utf8'),
      state: { reasons: {} },
      threshold: 1,
      limit: 20,
      today: '2026-11-23',
    });
    assert.match(decided.backlog, /编码 agent 后端不可用/);

    const proposals = analyzePipelineLogs({
      ndjsonText: JSON.stringify({ reason: 'agent_unavailable', message: 'Error: [unavailable]' }),
    });
    assert.equal(proposals.length, 1);
    assert.match(proposals[0].recommendation, /等待 Cursor agent 后端恢复/);
  });

  it('OPS-05: fix(workflow): 失败通知对齐真实任务号与钩子原因', () => {
    const classified = spawnSync('bash', ['-c', `
      set -euo pipefail
      AUTOMATION_NOTIFY_DISABLE=1
      PROJECT_ROOT="$1"
      source "$2"
      printf '%s\n' "$(automation_classify_message 'Secret Scan 命中')"
      printf '%s\n' "$(automation_classify_message 'Git Hook 拦截提交')"
      automation_notify_action_for_reason secret_scan logs/daily-fix.log
    `, 'bash', ROOT, RUN_RECORD], { encoding: 'utf8' });
    assert.equal(classified.status, 0, classified.stderr);
    const lines = classified.stdout.trim().split('\n');
    assert.equal(lines[0], 'secret_scan');
    assert.equal(lines[1], 'commit_hook_failed');
    const action = lines.slice(2).join('\n');
    assert.match(action, /密钥扫描/);
    assert.doesNotMatch(action, /打开 docs\/qa_report\.md/);

    assert.equal(resolveFailedTaskId({
      branch: 'auto-fix/s22-20261125',
      marker: 'S99\n',
      frozen: 'S7',
    }), 'S22');
    assert.equal(resolveFailedTaskId({
      branch: 'main',
      marker: 'S14\n',
      frozen: 'S7',
    }), 'S14');
    assert.equal(resolveFailedTaskId({
      branch: 'main',
      frozen: 'S7',
    }), 'S7');
  });

  it('OPS-06: fix(e2e): [P0-5][B33] 给 E2E 开发服务器注入签名密钥', () => {
    const src = fs.readFileSync(PLAYWRIGHT, 'utf8');
    const at = src.indexOf('webServer:');
    assert.ok(at >= 0);
    const block = src.slice(at, at + 600);
    assert.match(block, /VITE_AI_CLIENT_ID:\s*'[^']+'/);
    assert.match(block, /VITE_AI_CLIENT_SECRET:\s*'[^']+'/);
  });

  it('OPS-07: fix(ci): Job Summary 只保留 qa 报告并去掉 git log 拷贝', () => {
    const qa = fs.readFileSync(QA_YML, 'utf8');
    assert.match(qa, /cat docs\/qa_report\.md > "\$GITHUB_STEP_SUMMARY"/);
    assert.doesNotMatch(qa, /qa_report\.md >> "\$GITHUB_STEP_SUMMARY"/);
    const vitest = fs.readFileSync(VITEST_CONFIG, 'utf8');
    assert.match(vitest, /reporters:\s*\['default'\]/);
    const report = fs.readFileSync(FORMAT_QA, 'utf8');
    assert.doesNotMatch(report, /extractGitFixes/);
    assert.match(report, /## 3\. 上线准出门禁结论/);
  });

  it('OPS-08: fix(automation): 队列回写容忍表格对齐空格，匹配失败则报错', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-queue-'));
    const backlog = path.join(dir, 'backlog.md');
    const original = [
      '## 队列表',
      '| ID | 类型 | 来源 | 分级 | 状态 | 优先级 | risk | 任务 |',
      '| A6  | fix | user | auto   | todo | 1 | low | 对齐空格 |',
      '## 修订记录',
      '| 2026-01-01 | 初始 |',
      '',
    ].join('\n');
    fs.writeFileSync(backlog, original, 'utf8');
    const ok = spawnSync('bash', ['-c', `
      set -euo pipefail
      PROJECT_ROOT="$1"
      BACKLOG_PATH="$2"
      source "$3"
      backlog_writeback_done A6 "对齐空格" ""
    `, 'bash', dir, backlog, BACKLOG_QUEUE], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr || ok.stdout);
    const written = fs.readFileSync(backlog, 'utf8');
    assert.match(written, /\| A6\s+\| fix \| user \| auto\s+\| done \|/);
    assert.doesNotMatch(written, /\| A6[^|\n]*\|[^|\n]*\|[^|\n]*\|[^|\n]*\|\s*todo\s*\|/);

    fs.writeFileSync(backlog, original, 'utf8');
    const missing = spawnSync('bash', ['-c', `
      set -euo pipefail
      PROJECT_ROOT="$1"
      BACKLOG_PATH="$2"
      source "$3"
      backlog_writeback_done Z9 "不存在" ""
    `, 'bash', dir, backlog, BACKLOG_QUEUE], { encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
    assert.equal(fs.readFileSync(backlog, 'utf8'), original);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('OPS-09: fix(automation): 补全 daily-fix 审核返修循环的 done/fi 闭合', () => {
    const parsed = spawnSync('bash', ['-n', DAILY_FIX], { encoding: 'utf8' });
    assert.equal(parsed.status, 0, parsed.stderr);
  });

  it('OPS-10: fix(automation): daily-fix 生成符合仓库规范的完整提交信息', () => {
    const daily = fs.readFileSync(DAILY_FIX, 'utf8');
    const sandbox = fs.readFileSync(GIT_SANDBOX, 'utf8');
    assert.match(sandbox, /git commit -F "\$msg_file"/);
    assert.match(daily, /git_sandbox_commit_all "\$MSG_FILE"/);
    assert.doesNotMatch(daily, /head -n 1/);
    const fn = extractBashFunction(daily, 'write_fallback_msg');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-msg-'));
    const msgFile = path.join(dir, 'msg');
    const oneLine = path.join(dir, 'one-line');
    fs.writeFileSync(oneLine, 'fix(llm-pipeline): 只有标题\n', 'utf8');
    const written = spawnSync('bash', ['-c', `
      set -euo pipefail
      ITEM_TYPE=fix
      SOURCE_ID=scan
      ID=S1
      TASK_TEXT='占位任务'
      ENGINE=agent
      MSG_FILE="$1"
      ${fn}
      write_fallback_msg
    `, 'bash', msgFile], { encoding: 'utf8' });
    assert.equal(written.status, 0, written.stderr);
    const body = fs.readFileSync(msgFile, 'utf8');
    assert.match(body, /问题现象/);
    assert.match(body, /根因分析/);
    assert.match(body, /解决方案/);
    const pass = spawnSync('bash', [CHECK_COMMIT, msgFile], { encoding: 'utf8' });
    assert.equal(pass.status, 0, pass.stdout + pass.stderr);
    const fail = spawnSync('bash', [CHECK_COMMIT, oneLine], { encoding: 'utf8' });
    assert.notEqual(fail.status, 0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
