#!/usr/bin/env bash
# 已合入 main 的 PR 对应仍为 todo/waiting_ack 的项：写「ID 完成」并改 done。
# 覆盖 auto-* 手合、标题 [ID]、以及 osv 旁支按包名匹配。
# 用法:
#   ./scripts/automation/close-queue-from-merged-prs.sh            # 只改工作区
#   ./scripts/automation/close-queue-from-merged-prs.sh --commit   # 有变化则提交，不 push
#   ./scripts/automation/close-queue-from-merged-prs.sh --dry-run
#   ./scripts/automation/close-queue-from-merged-prs.sh --days 14
set -euo pipefail

AUTOMATION_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$AUTOMATION_DIR/../.." && pwd)"
cd "$PROJECT_ROOT"

DO_COMMIT=0
ARGS=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --commit)
      DO_COMMIT=1
      shift
      ;;
    --dry-run)
      ARGS+=(--dry-run)
      shift
      ;;
    --days)
      [ -n "${2:-}" ] || { echo "未知参数: --days 需要数字" >&2; exit 2; }
      ARGS+=(--days "$2")
      shift 2
      ;;
    *)
      echo "未知参数: $1" >&2
      exit 2
      ;;
  esac
done

node "$AUTOMATION_DIR/close-queue-from-merged-prs.js" "${ARGS[@]}"

if [ "$DO_COMMIT" != "1" ]; then
  exit 0
fi
if git diff --quiet -- docs/backlog.md; then
  exit 0
fi
git add docs/backlog.md
if ! git commit -m "$(cat <<'EOF'
docs(backlog): 按已合入 PR 销账对应队列项

【问题现象 (Symptoms)】
- 旁支或手合 PR 已把实现合进 main，但队列表仍为 todo/waiting_ack，日修重复领取。

【根因分析 (Root Cause)】
- 非 auto-* 销账路径不会写「ID 完成」；high Draft 手合后也依赖人补完成记录。

【解决方案 (Solution)】
- close-queue-from-merged-prs 扫描近期已合 PR，按分支/标题 ID 或 osv 包名匹配后写完成记录并改 done。
EOF
)"; then
  echo "❌ 已合 PR 销账提交被钩子取消，还原 docs/backlog.md，避免留下暂存区。"
  git restore --staged --worktree -- docs/backlog.md
  exit 1
fi
echo "已提交按合入 PR 的队列表销账"
