#!/usr/bin/env bash
# F2421 本机挂载入口：低频跑 F23 审计排行壳，并把业务 backlog 提案就地提交。
# 不提交会让工作区变脏、次日 daily-fix-cron 以 dirty_worktree 拒跑；
# 提交留在当前本地分支、不推送远端，随下一条日修 PR 进入 origin（OPS-03 模式）。
# 与 F13 挂载（process-log-analyze-mount.sh）、process-decide-cron、日修并存、互不替代；
# 不注册系统定时任务（定时表里只引用本脚本，真挂载属 F2422）。
# 运行前 docs/backlog.md 已有未提交改动则不跑，避免把人手改动混进提交；不替人暂存或丢弃改动。
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1090
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$PROJECT_ROOT"

if [ -n "$(git status --porcelain -- docs/backlog.md)" ]; then
  echo "❌ docs/backlog.md 已有未提交改动，本次不跑审计排行，避免把人手改动混进提交。"
  exit 1
fi

"$PROJECT_ROOT/scripts/automation/audit-reason-rank-cron.sh"

if [ -z "$(git status --porcelain -- docs/backlog.md)" ]; then
  exit 0
fi

git add docs/backlog.md
if ! git commit -m "docs(backlog): [flywheel] F23 审计排行提案落盘

- audit-reason-rank 本机挂载（F2421）产出；提交留在本地分支，随下一条日修 PR 进入 origin。" -- docs/backlog.md; then
  echo "❌ 提案落盘提交被钩子取消，还原 docs/backlog.md，避免次日日修被脏树挡住。"
  git restore --staged --worktree -- docs/backlog.md
  exit 1
fi
