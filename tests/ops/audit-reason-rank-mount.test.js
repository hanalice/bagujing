/**
 * F2421：审计排行挂载包装在临时 git 仓里调桩 F23 壳，只提交业务 backlog。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPTS = path.resolve(import.meta.dirname, '../../scripts/automation');
const MOUNT = path.join(SCRIPTS, 'audit-reason-rank-mount.sh');

const STUB_CRON = `#!/usr/bin/env bash
set -euo pipefail
echo called >> "$STUB_MARKER"
if [ "\${STUB_EDIT:-0}" = "1" ]; then
  echo "| A9 | feat | audit | assist | todo | 99 |  | 桩提案 |" >> docs/backlog.md
fi
`;

/** 去掉 GIT_* 变量并隔离 HOME，避免在钩子里跑测试时误操作外层仓库。 */
function cleanEnv(home, extra = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  return { ...env, HOME: home, ...extra };
}

/** 建临时 git 仓：含业务 / 流程 backlog、挂载脚本副本与桩 F23 壳，返回路径与执行器。 */
function setupRepo({ failCommitMsg = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-mount-'));
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo');
  const hooks = path.join(root, 'hooks');
  const marker = path.join(root, 'stub-called');
  fs.mkdirSync(home);
  fs.mkdirSync(hooks);
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'scripts/automation'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/backlog.md'), '## 队列表\n\n| ID | 类型 |\n');
  fs.writeFileSync(path.join(repo, 'docs/process-backlog.md'), 'PROCESS_BACKLOG_SENTINEL_F2421\n');
  fs.copyFileSync(MOUNT, path.join(repo, 'scripts/automation/audit-reason-rank-mount.sh'));
  fs.writeFileSync(path.join(repo, 'scripts/automation/audit-reason-rank-cron.sh'), STUB_CRON);
  fs.chmodSync(path.join(repo, 'scripts/automation/audit-reason-rank-mount.sh'), 0o755);
  fs.chmodSync(path.join(repo, 'scripts/automation/audit-reason-rank-cron.sh'), 0o755);

  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: cleanEnv(home) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('config', 'user.email', 'mount@example.test');
  git('config', 'user.name', 'mount-test');
  git('config', 'core.hooksPath', hooks);
  git('add', '.');
  git('commit', '-q', '-m', 'chore: 初始化\n\n- 夹具');
  if (failCommitMsg) {
    fs.writeFileSync(path.join(hooks, 'commit-msg'), '#!/usr/bin/env bash\nexit 1\n');
    fs.chmodSync(path.join(hooks, 'commit-msg'), 0o755);
  }

  const run = (extra = {}) => spawnSync(
    'bash',
    [path.join(repo, 'scripts/automation/audit-reason-rank-mount.sh')],
    { cwd: root, encoding: 'utf8', env: cleanEnv(home, { STUB_MARKER: marker, ...extra }) },
  );
  const stubCalls = () => (fs.existsSync(marker)
    ? fs.readFileSync(marker, 'utf8').trim().split('\n').length
    : 0);
  return { repo, git, run, stubCalls };
}

describe('audit-reason-rank-mount（F2421）', () => {
  it('UT-AUDIT-MOUNT-01 桩不改 md：无新提交、退出 0', () => {
    const { git, run, stubCalls } = setupRepo();
    const head = git('rev-parse', 'HEAD');
    const r = run();
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.equal(stubCalls(), 1);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(git('status', '--porcelain'), '');
  });

  it('UT-AUDIT-MOUNT-02 桩改 md：恰一条本地提交且只含业务 backlog', () => {
    const { repo, git, run } = setupRepo();
    const head = git('rev-parse', 'HEAD');
    const processBefore = fs.readFileSync(path.join(repo, 'docs/process-backlog.md'), 'utf8');
    const r = run({ STUB_EDIT: '1' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.equal(git('rev-list', '--count', `${head}..HEAD`), '1');
    assert.equal(git('diff', '--name-only', head, 'HEAD'), 'docs/backlog.md');
    assert.match(git('log', '-1', '--format=%s'), /^docs\(backlog\): \[flywheel\] /);
    assert.match(fs.readFileSync(path.join(repo, 'docs/backlog.md'), 'utf8'), /桩提案/);
    assert.equal(fs.readFileSync(path.join(repo, 'docs/process-backlog.md'), 'utf8'), processBefore);
    assert.equal(git('status', '--porcelain'), '');
  });

  it('UT-AUDIT-MOUNT-03 运行前 backlog 已脏：不调 F23、不提交、非零退出', () => {
    const { repo, git, run, stubCalls } = setupRepo();
    const head = git('rev-parse', 'HEAD');
    const backlog = path.join(repo, 'docs/backlog.md');
    fs.appendFileSync(backlog, '人手改动\n');
    const dirty = fs.readFileSync(backlog, 'utf8');
    const r = run({ STUB_EDIT: '1' });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /docs\/backlog\.md 已有未提交改动/);
    assert.equal(stubCalls(), 0);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(fs.readFileSync(backlog, 'utf8'), dirty);
    assert.equal(git('stash', 'list'), '');
  });

  it('UT-AUDIT-MOUNT-04 提交被钩子取消：还原 backlog、非零退出', () => {
    const { git, run, stubCalls } = setupRepo({ failCommitMsg: true });
    const head = git('rev-parse', 'HEAD');
    const r = run({ STUB_EDIT: '1' });
    assert.notEqual(r.status, 0);
    assert.equal(stubCalls(), 1);
    assert.match(r.stdout, /还原 docs\/backlog\.md/);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(git('status', '--porcelain'), '');
  });

  it('UT-AUDIT-MOUNT-05 不做：不注册定时任务、不 push/stash、日修不引用', () => {
    const src = fs.readFileSync(MOUNT, 'utf8');
    for (const banned of ['crontab', 'schtasks', 'git push', 'git stash']) {
      assert.ok(!src.includes(banned), `挂载脚本不应含 ${banned}`);
    }
    assert.match(src, /process-decide-cron/);
    assert.match(src, /process-log-analyze-mount\.sh/);
    assert.match(src, /并存、互不替代/);
    assert.match(src, /不注册系统定时任务/);
    assert.match(src, /audit-reason-rank-cron\.sh/);
    const dailyFix = fs.readFileSync(path.join(SCRIPTS, 'daily-fix.sh'), 'utf8');
    assert.ok(!dailyFix.includes('audit-reason-rank-mount'));
  });
});
