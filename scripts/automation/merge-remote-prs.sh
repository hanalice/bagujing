#!/usr/bin/env bash
# ==============================================================================
# 脚本名称: merge-remote-prs.sh
# 脚本作用: 独立决定并合并远端未合入的周扫描 / 日修 PR。不读取选任务逻辑。
# 使用方式:
#   ./scripts/automation/merge-remote-prs.sh
# 退出码:
#   0  没有待处理 Ready∧low PR，或已按规则合并并快进本地 main。调用方可开新一轮日修。
#   1  Ready∧low 日修 PR 不能合并（多于一条、qa 未过、冲突、状态未知）或周扫描合并失败。
# 规则:
#   chore/weekly-scan-<日期>  不看 qa，可合并则直接 merge。
#   auto-fix|feat：
#     只处理 isDraft=false 且 backlog risk=low 的 PR（Ready∧low）。
#     Draft / risk=high（缺省 high）跳过，不挡飞轮、永不自动合。
#     Ready∧low 0 条：不处理
#     Ready∧low 多于 1 条：一条都不合，退出 1
#     恰好 1 条且 qa SUCCESS、可合并：merge
#     仅 docs/backlog.md 冲突：按 done 胜出规则收回后再 merge
# ==============================================================================

set -euo pipefail

AUTOMATION_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$AUTOMATION_DIR/../.." && pwd)"
cd "$PROJECT_ROOT"

die() { echo "❌ $*" >&2; exit 1; }

# shellcheck source=lib/backlog-queue.sh
source "$AUTOMATION_DIR/lib/backlog-queue.sh"

require_gh() {
  command -v gh >/dev/null 2>&1 || die "未找到 gh CLI"
  gh auth status -h github.com >/dev/null 2>&1 || die "gh 未登录，无法查看或合并 PR"
}

ensure_clean_main() {
  [ -z "$(git status --porcelain)" ] || die "工作区有未提交改动，请先处理干净再合并远端 PR"
  local attempt=1
  while [ "$attempt" -le 3 ]; do
    git fetch origin && break
    [ "$attempt" -eq 3 ] && die "git fetch 失败"
    attempt=$((attempt + 1))
    sleep 5
  done
  git checkout main
  git merge --ff-only origin/main
}

ff_main() {
  git fetch origin
  git merge --ff-only origin/main
}

# 列出开放 PR。输出 number、url、headRefName、isDraft（true/false），按创建时间从早到晚。
list_open_auto() {
  gh pr list --base main --state open --limit 100 \
    --json number,url,headRefName,createdAt,isDraft \
    --jq '[.[] | select(.headRefName | test("^auto-(fix|feat)/[a-z][0-9]+-[0-9]{8}$"))] | sort_by(.createdAt) | .[] | [.number, .url, .headRefName, (.isDraft|tostring)] | @tsv'
}

list_open_weekly() {
  gh pr list --base main --state open --limit 100 \
    --json number,url,headRefName,createdAt,isDraft \
    --jq '[.[] | select(.headRefName | test("^chore/weekly-scan-[0-9]{8}$"))] | sort_by(.createdAt) | .[] | [.number, .url, .headRefName] | @tsv'
}

pr_mergeable() {
  gh pr view "$1" --json mergeable -q .mergeable
}

pr_qa_verdict() {
  gh pr view "$1" --json statusCheckRollup --jq '
    def qa: [.statusCheckRollup[]? | select(.name == "qa" or .name == "QA / qa")];
    if (qa | length) == 0 then "missing"
    elif (qa[0].status != "COMPLETED") then "pending"
    elif (qa[0].conclusion == "SUCCESS") then "pass"
    else "fail"
    end
  '
}

# 该 auto 分支对应 backlog risk 是否为 low（可进自动合车道）。
pr_is_auto_low() {
  local head="$1"
  local id risk
  id="$(backlog_id_from_auto_branch "$head")"
  [ -n "$id" ] || return 1
  risk="$(backlog_read_risk "$id")"
  [ "$risk" = "low" ]
}

merge_and_ff() {
  local url="$1"
  local state
  if ! gh pr merge "$url" --merge --delete-branch; then
    state="$(gh pr view "$url" --json state -q .state)"
    [ "$state" = "MERGED" ] || die "合并失败：$url"
    echo "⚠️ PR 已合并，删除远端分支未完成：$url"
  fi
  ff_main
  echo "✅ 已合并并快进 main：$url"
}

merge_weekly_scans() {
  local raw line number url head mergeable
  raw="$(list_open_weekly)"
  while IFS=$'\t' read -r number url head; do
    [ -n "${number:-}" ] || continue
    mergeable="$(pr_mergeable "$url")"
    case "$mergeable" in
      MERGEABLE)
        echo "🔀 直接合并周扫描 #$number $head"
        merge_and_ff "$url"
        ;;
      CONFLICTING)
        die "周扫描 #$number 与 main 冲突，不合并：$url"
        ;;
      *)
        die "周扫描 #$number 合并状态为 ${mergeable:-空}，本次不合并：$url"
        ;;
    esac
  done <<< "$raw"
}

resolve_backlog_conflict() {
  local head="$1"
  local work
  work="$(mktemp -d)"
  git fetch origin "$head"
  git worktree add --detach "$work" origin/main
  set +e
  (
    set -euo pipefail
    cd "$work"
    git merge --no-commit --no-ff "origin/$head" >/dev/null 2>&1 || true
    conflicts="$(git diff --name-only --diff-filter=U)"
    [ "$conflicts" = "docs/backlog.md" ]
    git show :2:docs/backlog.md >"$work/ours.md"
    git show :3:docs/backlog.md >"$work/theirs.md"
    node "$AUTOMATION_DIR/backlog-reconcile.js" union "$work/ours.md" "$work/theirs.md" "$work/docs/backlog.md"
    git add docs/backlog.md
    merge_msg="$(git rev-parse --git-path MERGE_MSG)"
    git commit -F "$merge_msg"
    git push origin "HEAD:refs/heads/$head"
  )
  local code=$?
  set -e
  git worktree remove --force "$work" >/dev/null 2>&1 || true
  rm -rf "$work"
  return "$code"
}

# 仅 Ready∧low：0 条跳过；多于 1 条全部留下；恰好 1 条且 qa 已通过才合并。
# high / Draft 只打印跳过，不占槽、不失败。
merge_auto_prs() {
  local -a ready_low=()
  local raw line number url head is_draft
  raw="$(list_open_auto)"
  while IFS=$'\t' read -r number url head is_draft; do
    [ -n "${number:-}" ] || continue
    if [ "$is_draft" = "true" ]; then
      echo "ℹ️ 跳过 Draft 旁路 #$number $head（不占自动槽）"
      continue
    fi
    if ! pr_is_auto_low "$head"; then
      echo "ℹ️ 跳过 high/未标 low #$number $head（永不自动合；不占自动槽）"
      continue
    fi
    ready_low+=("$number"$'\t'"$url"$'\t'"$head")
  done <<< "$raw"

  if [ "${#ready_low[@]}" -eq 0 ]; then
    echo "ℹ️ 没有 Ready∧low 的日修 PR 需要自动合并"
    return 0
  fi
  if [ "${#ready_low[@]}" -gt 1 ]; then
    echo "❌ Ready∧low 日修 PR 多于 1 条，不自动挑选：" >&2
    printf '  %s\n' "${ready_low[@]}" >&2
    exit 1
  fi

  IFS=$'\t' read -r number url head <<< "${ready_low[0]}"
  local verdict mergeable
  verdict="$(pr_qa_verdict "$url")"
  case "$verdict" in
    pass) ;;
    pending|missing)
      die "日修 #$number qa 尚未完成（$verdict），本次不合并、不开新任务：$url"
      ;;
    *)
      die "日修 #$number qa 未通过（$verdict），本次不合并、不开新任务：$url"
      ;;
  esac

  mergeable="$(pr_mergeable "$url")"
  case "$mergeable" in
    MERGEABLE)
      echo "🔀 合并日修 #$number $head（Ready∧low 且 qa 已通过）"
      merge_and_ff "$url"
      ;;
    CONFLICTING)
      echo "⚠️ 日修 #$number 与 main 冲突，尝试只收回 docs/backlog.md：$url"
      if ! resolve_backlog_conflict "$head"; then
        die "日修 #$number 的冲突不能按队列表规则收回，不合并：$url"
      fi
      mergeable="$(pr_mergeable "$url")"
      if [ "$mergeable" != "MERGEABLE" ]; then
        die "日修 #$number 收回队列表后仍是 ${mergeable:-空}，本次不合并：$url"
      fi
      echo "🔀 队列表已收回，合并日修 #$number $head"
      merge_and_ff "$url"
      ;;
    *)
      die "日修 #$number 合并状态为 ${mergeable:-空}，本次不合并：$url"
      ;;
  esac
}

require_gh
ensure_clean_main
merge_weekly_scans
merge_auto_prs
echo "✅ 远端 PR 处理完毕，可以开启新一轮日修"
