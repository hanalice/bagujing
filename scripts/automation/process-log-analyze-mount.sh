#!/usr/bin/env bash
# F142 本机挂载入口：低频跑 F13 分析壳，并把 process-backlog 提案就地提交。
# 不提交会让工作区变脏、次日 daily-fix-cron 以 dirty_worktree 拒跑；
# 提交留在本地 main，与队列表收回同规：随下一条日修 PR 进入 origin（OPS-03 模式）。
# 与 process-decide-cron 并存、互不替代；不注册系统定时任务（crontab 里只引用本脚本）。
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1090
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$PROJECT_ROOT"

"$PROJECT_ROOT/scripts/automation/process-log-analyze-cron.sh"

if git diff --quiet -- docs/process-backlog.md; then
  exit 0
fi

git add docs/process-backlog.md
if ! git commit -m "docs(process-backlog): [flywheel] F13 低频分析提案落盘

- process-log-analyze 本机挂载（F142）产出；提交留在本地 main，随下一条日修 PR 进入 origin。"; then
  echo "❌ 提案落盘提交被钩子取消，还原 docs/process-backlog.md，避免次日日修被脏树挡住。"
  git restore --staged --worktree -- docs/process-backlog.md
  exit 1
fi
