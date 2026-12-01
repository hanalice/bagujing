#!/usr/bin/env bash
# ==============================================================================
# 脚本名称: daily-fix.sh
# 脚本作用: 从 docs/backlog.md 取一项 auto/todo，驱动编码 agent 完成并开 PR
# 使用方式:
#   ./scripts/automation/daily-fix.sh                 # 取优先级最小的 auto/todo 项，提交前人工确认
#   ./scripts/automation/daily-fix.sh --task A81      # 指定任务号
#   ./scripts/automation/daily-fix.sh --queue process # 读 docs/process-backlog.md，不读业务队列
#   ./scripts/automation/daily-fix.sh --dry-run       # 只打印规格阶段 + 编码阶段将要下发的 prompt
#   ./scripts/automation/daily-fix.sh --yes --push    # 无人值守：提交、推送并用 gh 开 PR
# 环境变量:
#   ENGINE=cursor-agent|claude  指定编码 agent，默认优先 cursor-agent
#   REVIEW_MODEL                审核 agent 的模型；不设则与编码 agent 同引擎但新开会话
#   MAX_REVIEW_REPAIR           审核失败后允许编码 agent 返修的次数，默认 1
#   GH_TOKEN / gh auth login    --push 时自动 gh pr create，需已登录
# ==============================================================================

set -euo pipefail

AUTOMATION_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$AUTOMATION_DIR/../.." && pwd)"
cd "$PROJECT_ROOT"

die() {
  if [ -z "${RUN_REASON:-}" ]; then
    RUN_REASON="$(automation_classify_message "$*")"
  fi
  echo "❌ $*" >&2
  exit 1
}

# shellcheck source=lib/agent-loop.sh
source "$AUTOMATION_DIR/lib/agent-loop.sh"
# shellcheck source=lib/git-sandbox.sh
source "$AUTOMATION_DIR/lib/git-sandbox.sh"
# shellcheck source=lib/backlog-queue.sh
source "$AUTOMATION_DIR/lib/backlog-queue.sh"
# shellcheck source=lib/run-record.sh
source "$AUTOMATION_DIR/lib/run-record.sh"
# shellcheck source=lib/spec-doc.sh
source "$AUTOMATION_DIR/lib/spec-doc.sh"

RUN_KIND="daily-fix"
RUN_STAGE="select"
RUN_TASK=""
RUN_REASON=""
RUN_PR=""
RUN_QA=""
RUN_RECORD=1
_record_daily_fix() {
  local code=$?
  rm -f "${MSG_FILE:-}"
  [ "$RUN_RECORD" = "1" ] || return 0
  local reason="${RUN_REASON:-}"
  if [ -z "$reason" ]; then
    if [ "$code" -eq 0 ]; then
      reason=ok
    elif [ -n "${RUN_LOG:-}" ] && [ -f "${RUN_LOG}" ]; then
      reason="$(automation_classify_log_tail "$RUN_LOG")"
    else
      reason=unknown
    fi
  fi
  # 供 cron 兜底取「刚失败的任务号」，避免写回 done 后读到下一条 auto。
  if [ -n "${RUN_TASK:-}" ]; then
    mkdir -p "${LOG_DIR:-$PROJECT_ROOT/logs}"
    printf '%s\n' "$RUN_TASK" >"${LOG_DIR:-$PROJECT_ROOT/logs}/.last-daily-fix-task"
  fi
  automation_record "$RUN_KIND" "$RUN_TASK" "$RUN_STAGE" "$reason" "$code" "$RUN_PR" "$RUN_QA"
}
trap _record_daily_fix EXIT

LOG_DIR="$PROJECT_ROOT/logs"
LEVEL="auto"
TASK_ID=""
QUEUE="product"
ASSUME_YES=0
DRY_RUN=0
DO_PUSH=0
SKIP_REVIEW=0
MAX_REPAIR="${MAX_REPAIR:-1}"
MAX_REVIEW_REPAIR="${MAX_REVIEW_REPAIR:-1}"
ENGINE="${ENGINE:-auto}"

while [ $# -gt 0 ]; do
  case "$1" in
    --task) TASK_ID="${2:?--task 需要任务号，如 A4}"; shift 2 ;;
    --level) LEVEL="${2:?--level 需要 auto|assist|manual}"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --push) DO_PUSH=1; shift ;;
    --skip-review) SKIP_REVIEW=1; shift ;;
    --engine) ENGINE="${2:?--engine 需要 cursor-agent|claude}"; shift 2 ;;
    --queue) QUEUE="${2:?--queue 需要 product|process}"; shift 2 ;;
    -h|--help) RUN_RECORD=0; sed -n '2,16p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done

agent_prepare_cli_path
agent_resolve_engine
# 仅 Ready∧low 占自动槽；Draft / high 旁路不挡下一条 low（方案 B）。
if [ "$DO_PUSH" = "1" ] && [ "${ALLOW_CONCURRENT_AUTO:-}" != "1" ] && command -v gh >/dev/null 2>&1; then
  OPEN_READY_LOW=""
  while IFS=$'\t' read -r head is_draft; do
    [ -n "${head:-}" ] || continue
    [ "$is_draft" = "true" ] && continue
    id="$(backlog_id_from_auto_branch "$head")"
    [ -n "$id" ] || continue
    [ "$(backlog_read_risk "$id")" = "low" ] || continue
    OPEN_READY_LOW="${OPEN_READY_LOW}${OPEN_READY_LOW:+, }${head}"
  done < <(gh pr list --base main --state open --limit 50 \
    --json headRefName,isDraft \
    --jq '[.[] | select(.headRefName | test("^auto-(fix|feat)/"))] | .[] | [.headRefName, (.isDraft|tostring)] | @tsv' 2>/dev/null || true)
  if [ -n "$OPEN_READY_LOW" ]; then
    die "已有 Ready∧low 日修 PR，拒绝再开一条：$OPEN_READY_LOW"
  fi
fi
if [ "$QUEUE" = "process" ]; then
  BACKLOG_PATH="$PROJECT_ROOT/docs/process-backlog.md"
elif [ "$QUEUE" != "product" ]; then
  die "--queue 只接受 product 或 process"
fi
[ -f "$BACKLOG_PATH" ] || die "待办队列不存在: $BACKLOG_PATH"

# ------------------------------------------------------------------------------
# 1. 选取任务（只执行 auto + todo；split/assist/manual 须先拆并冻契约）
# ------------------------------------------------------------------------------
ROW="$(backlog_read_row "$TASK_ID" "$LEVEL")"
[ -n "$ROW" ] || die "队列中没有可执行任务（--task='$TASK_ID' --level='$LEVEL'）"

IFS=$'\t' read -r ID ITEM_TYPE SOURCE_ID ROW_LEVEL STATUS TASK_TEXT ITEM_RISK <<< "$ROW"
ITEM_RISK="$(backlog_normalize_risk "${ITEM_RISK:-}")"

[ "$STATUS" = "todo" ] || die "$ID 状态为 $STATUS，不能执行（waiting_ack 等人手合；split 父项请改做子项）"
if [ "$ROW_LEVEL" != "auto" ]; then
  die "$ID 分级为 $ROW_LEVEL。assist/manual 须先拆条子项、写入契约冻结，再把子项改为 auto"
fi
if [ "$ITEM_TYPE" != "fix" ] && [ "$ITEM_TYPE" != "feat" ]; then
  die "$ID 类型为 '$ITEM_TYPE'，只接受 fix 或 feat"
fi
backlog_contract_frozen "$ID" || die "$ID 缺少契约冻结（### $ID 小节须含做 / 不做 / residual），拒绝执行"

RUN_TASK="$ID"
echo "🎯 任务 $ID [$SOURCE_ID] ($ITEM_TYPE/$ROW_LEVEL/risk=$ITEM_RISK): $TASK_TEXT"
echo "🔧 编码引擎：$ENGINE"
if [ "$ITEM_RISK" = "high" ]; then
  echo "⚠️ risk=high：完成后将开 Draft PR、队列表写 waiting_ack，不自动合、不占 Ready∧low 槽"
fi

# ------------------------------------------------------------------------------
# 2. 组装 prompt（backlog 契约 + 可选内部 HLD 背景）
# ------------------------------------------------------------------------------
CONTEXT="$(backlog_collect_context "$ID" "$SOURCE_ID")"

# 放在 logs/（已被 gitignore）而非 /tmp：Claude Code 的写工具默认只允许写工作区内路径
mkdir -p "$LOG_DIR"
MSG_FILE="$LOG_DIR/.daily-fix-commit-msg"
rm -f "$MSG_FILE"

# 规格是否合格：第 1 章不得改；用例表行有增删，或表格已覆盖当前 ID 且文件未改。
spec_phase_ok() {
  local tmp base
  tmp="$(mktemp -d)"
  base="$tmp/base.md"
  if ! git show "$BASE_BRANCH:docs/test_cases.md" >"$base" 2>/dev/null; then
    : >"$base"
  fi
  spec_phase_ok_files "$base" "$PROJECT_ROOT/docs/test_cases.md" "$ID"
  local rc=$?
  rm -rf "$tmp"
  return "$rc"
}

tests_source_changed() {
  git_sandbox_list_paths | grep -qE '^(backend/src/tests/|frontend/.+\.spec\.ts$|frontend/e2e/)'
}

commit_msg_instructions() {
  if [ "$ITEM_TYPE" = "feat" ]; then
    cat <<EOF
   第一行：feat(<scope>): [$SOURCE_ID][$ID] <不超过 40 字的中文摘要>
   （scope 取主要改动模块，例如 ai-guard / chat / answer / llm）
   第二行：空行
   之后依次给出小节，标题必须使用【】包裹，不要用 # 开头：

   【背景 (Background)】
   - 需求来源与痛点
   【设计概述 (Design)】
   - 核心方案与取舍（对照 backlog 契约的做 / 不做）
   【变更内容 (Changes)】
   - 具体改动点
   【测试与兼容性 (Testing & Compatibility)】
   - 新增/修改了哪些 \`docs/test_cases.md\` 用例 ID，验证结果如何
EOF
  else
    cat <<EOF
   第一行：fix(<scope>): [$SOURCE_ID][$ID] <不超过 40 字的中文摘要>
   （scope 取主要改动模块，例如 ai-guard / chat / answer / llm）
   第二行：空行
   之后依次给出三个小节，小节标题必须使用【】包裹，不要用 # 开头：

   【问题现象 (Symptoms)】
   - 用户可见的异常表现与影响范围
   【根因分析 (Root Cause)】
   - 定位到的代码位置与导致异常的因果链
   【解决方案 (Solution)】
   - 具体改动点，以及新增/修改了哪些测试与 \`docs/test_cases.md\` 中的用例 ID、验证结果如何
EOF
  fi
}

build_spec_prompt() {
  cat <<EOF
你在 DevAsk（职问AI）仓库中做**测试设计**，还不是写实现。仓库根目录：$PROJECT_ROOT

## 待办
- 队列编号：$ID
- 类型：$ITEM_TYPE
- 来源：$SOURCE_ID
- 任务描述：$TASK_TEXT

## 公开队列与契约（$BACKLOG_PATH）及可选内部 HLD 原文
$CONTEXT

## 本阶段唯一交付
只改 \`docs/test_cases.md\` 第 2–4 章的用例表。先读现有编号（UT / IT / SEC / E2E / UT-FE / MON），找出覆盖 backlog \`### $ID\` 所缺的用例行。契约仍以 backlog 为准，不要把「做 / 不做 / residual」抄进本文档。

## 硬性要求
1. **禁止**修改任何代码、测试文件、\`docs/backlog.md\`、\`docs/internal/\`、其它文档。不要 git。**禁止改第 1 章**（测试策略矩阵）。第 1 章只保留分层，禁止写入具体 backlog 条目。
2. 第 2–4 章已经有覆盖本任务的用例行（ID、场景、可判定预期）时，不要为了产生 diff 再改文件。缺行才新增或修订表格行。
3. 新增行遵循现有 ID 规则：\`层级-主题-序号\`（如 UT-CHAT-SSE-01）。能并入现有小节就并入，否则在第 2、3 或 4 章下开新小节。表行以 \`| UT-\` / \`| IT-\` / \`| SEC-\` / \`| E2E-\` / \`| MON-\` 开头。
4. 每一行必须写清：场景（输入/前置）和可判定的预期结果（含关键报文、状态码或调用顺序）。不要写「应表现正常」这类空话。
5. 这些 ID 是下一阶段测试代码的契约：\`it()\` 标题必须包含该 ID。
6. **无人值守**：由 daily-fix.sh 拉起，没有人类操作员。禁止问「请确认」「能否开始」。仓库里「先出计划再等确认」对本任务视为调用方已授权。缺用例就必须改表格；只写计划不改文件视为失败。表格已覆盖时保持文件不动。

${EXTRA_INSTRUCTION:-}
EOF
}

build_prompt() {
  cat <<EOF
你在 DevAsk（职问AI）仓库中完成一条已冻结契约的 backlog 项（类型 $ITEM_TYPE）。仓库根目录：$PROJECT_ROOT

## 待办
- 队列编号：$ID
- 类型：$ITEM_TYPE
- 来源：$SOURCE_ID
- risk：$ITEM_RISK（只读；禁止改队列表 risk 列）
- 任务描述：$TASK_TEXT

## 公开队列与契约（$BACKLOG_PATH）及可选内部 HLD 原文
$CONTEXT

## 工作顺序（必须按序，禁止先写测试再补文档）
1. 打开 \`docs/test_cases.md\` 第 2–4 章，确认已登记的用例 ID、场景与预期结果。若仍缺表格行，先补表再写代码。禁止改第 1 章。
2. 再改生产代码。对照 \`### $ID\` 的做 / 不做 / residual，不要做 residual 里的事。
3. 最后在 \`backend/src/tests/\` 新增或扩展单测：每个新 \`it()\` 标题包含文档中的用例 ID（如 \`UT-CHAT-SSE-01: ...\`），断言必须与表格「预期结果」一致。测试不联网、不调真实上游（沿用现有 mock 风格）。

## 硬性要求
1. 只做这一个任务，不要顺手改无关代码、不要重排格式、不要升级依赖。
2. 用例表在第 2–4 章。已有覆盖本任务的用例行时不要再改 \`docs/test_cases.md\`。缺行才补表格。只写测试但表格没有对应 ID，或只改文档不写测试，均视为未完成。禁止改第 1 章。
3. 后端测试命令是 \`cd backend && npm test\`（node:test），自己跑一遍确认通过。
4. 不要修改 \`docs/backlog.md\` 或 \`docs/internal/\`（含状态与 **risk 列**），回写由调用方脚本负责。
5. 不要执行任何 git 命令（add / commit / push / checkout 一律禁止）。
6. 完成后，把**完整的提交信息**（标题加正文）写入文件 $MSG_FILE，格式必须满足
   docs/git-commit-convention.md 与 .githooks/commit-msg 的校验，否则提交会被拦下：

$(commit_msg_instructions)

   正文用中文，只陈述这次改动的事实，不要写推销式总结。
7. **无人值守**：禁止问「请确认」「能否开始」；必须直接改代码与测试。仓库「等确认再执行」对本任务视为已授权。

${EXTRA_INSTRUCTION:-}
EOF
}

if [ "$DRY_RUN" = "1" ]; then
  RUN_RECORD=0
  echo "===== 阶段 1：测试设计（只改 docs/test_cases.md） ====="
  build_spec_prompt
  echo ""
  echo "===== 阶段 2：实现 + 按 ID 写测试 ====="
  build_prompt
  exit 0
fi

# ------------------------------------------------------------------------------
# 3. 前置检查：工作区必须干净，切到独立分支
# ------------------------------------------------------------------------------
git_sandbox_ensure_clean
agent_check_auth
[ "$DO_PUSH" = "1" ] && git_sandbox_require_gh

# 若 cron 刚拆条留下领先 main 的 commit，复用该分支并改名为 auto-*，PR 仍打向 main。
if [ "$ITEM_TYPE" = "feat" ]; then
  git_sandbox_prepare_task_branch "auto-feat/${ID,,}-$(date +%Y%m%d)" main
else
  git_sandbox_prepare_task_branch "auto-fix/${ID,,}-$(date +%Y%m%d)" main
fi

RUN_LOG="$LOG_DIR/daily-fix-$ID-$(date +%Y%m%d-%H%M%S).log"

# 跑编码/规格 agent；非 0 时按日志归类（含 agent_unavailable），避免 set -e 静默丢 reason。
run_engine_logged() {
  local label="$1"
  local build_fn="$2"
  local out_rc=0
  local statuses=""
  echo "$label"
  set +e
  "$build_fn" | invoke_engine 2>&1 | tee -a "$RUN_LOG"
  statuses="${PIPESTATUS[*]}"
  out_rc=$(echo "$statuses" | awk '{ print ($2 != "" ? $2 : $1) }')
  set -e
  if [ "${out_rc:-1}" -ne 0 ]; then
    RUN_REASON="$(automation_classify_log_tail "$RUN_LOG")"
    if [ "$RUN_REASON" = "unknown" ]; then
      RUN_REASON="$(automation_classify_message "$(tail -n 40 "$RUN_LOG" 2>/dev/null || true)")"
    fi
    die "编码引擎失败（exit=$out_rc，reason=${RUN_REASON}）"
  fi
}

run_agent() {
  RUN_STAGE="${RUN_STAGE:-implement}"
  run_engine_logged "🤖 调用 $ENGINE 修复中（日志：$RUN_LOG）..." build_prompt
}

run_spec_agent() {
  RUN_STAGE="spec"
  run_engine_logged "📋 阶段 1：登记 docs/test_cases.md（日志：$RUN_LOG）..." build_spec_prompt
}

on_spec_retry() {
  echo "🔁 规格不合格（${SPEC_FAIL_REASON:-missing}），发起第 $1 次返修..."
  case "${SPEC_FAIL_REASON:-missing}" in
    chapter1)
      EXTRA_INSTRUCTION="你改了第 1 章测试策略。请还原第 1 章。只在第 2–4 章表格新增或修订用例行（行首为 | UT- / IT- / SEC- / E2E- / MON-，含场景与可判定预期）。禁止把 backlog 的做 / 不做 / residual 抄进本文档。本阶段禁止写代码。"
      ;;
    not_table)
      EXTRA_INSTRUCTION="第 2 章之后的改动没有落在用例表行上。请新增或修订以 | UT- / IT- / SEC- / E2E- / MON- 开头的表格行。不要改第 1 章，不要抄契约散文。本阶段禁止写代码。"
      ;;
    *)
      EXTRA_INSTRUCTION="第 2–4 章还没有覆盖 $ID 的用例表行。请在对应章节新增表格行（ID、场景、可判定预期结果）。不要改第 1 章。本阶段禁止写代码。"
      ;;
  esac
}

run_spec_phase() {
  EXTRA_INSTRUCTION=""
  agent_until_pred spec_phase_ok "$MAX_REPAIR" \
    "规格阶段未在第 2–4 章写好用例表（或改动了第 1 章），拒绝继续编码。" \
    run_spec_agent on_spec_retry
  EXTRA_INSTRUCTION=""
  echo "✅ 规格阶段通过，进入实现阶段"
}

ensure_spec_synced_with_tests() {
  if tests_source_changed && ! spec_phase_ok; then
    return 1
  fi
  return 0
}

build_review_prompt() {
  cat <<EOF
你是独立的代码审核员，不是这次改动的作者。仓库：$PROJECT_ROOT
当前分支相对 $BASE_BRANCH 的 diff 就是待审对象。禁止修改任何文件，禁止 git add/commit/push。

## 任务完成标准（必须逐条对照，缺一条就 FAIL）
- 队列编号：$ID
- 类型：$ITEM_TYPE
- 来源：$SOURCE_ID
- 任务描述：$TASK_TEXT

## 公开队列契约与可选内部 HLD 原文
$CONTEXT

## 请检查
1. 用 \`git diff $BASE_BRANCH\` 看工作区相对基线的完整 diff（此时尚未 commit，不要只用 HEAD）。是否覆盖 \`### $ID\` 契约「做」的全部动作，且没有做「不做 / residual」里的事。
2. 用例必须在 \`docs/test_cases.md\` 第 2–4 章的表格里（ID、场景、可判定预期结果），且 \`it()\` 能对上。只改第 1 章，或只把 backlog 契约抄成项目符号，必须 FAIL。基线里已经有覆盖本 ID 的用例行时，不必为了产生 diff 再改文件。
3. 新增测试的 \`it()\` 标题是否包含文档中的用例 ID，断言是否与表格预期一致；是否锁住真正风险（例如把「失败应回补」测成正确行为，必须 FAIL）。
4. 测试全绿不等于任务完成。实现与 backlog 契约不一致，即使测试通过也判 FAIL。
5. 禁止改 \`docs/backlog.md\`（含 risk 列；状态回写由脚本负责）。若 diff 含该文件，必须 FAIL。
6. **过测捷径 / 弱断言（辅审重点）**：为凑绿而硬编码业务结果、复制期望字符串冒充实现、删除或放宽既有断言、把失败路径改成断言成功行为、引入仅服务测试且上线无调用方的死代码——任一条必须 FAIL。

无人值守：禁止问「请确认」；直接给出审查结论和 REVIEW_VERDICT 行。主裁判仍是契约+测试+CI；你只抓「绿了但没做完 / 测文档不同步 / 明显弱断言与捷径」。

## 输出格式（脚本只认最后一次出现的 REVIEW_VERDICT 行）
先用中文写理由：对照了完成标准的哪几条、diff 里的证据、测试是否锁住了真正风险。
然后单独一行：
REVIEW_VERDICT: PASS
或
REVIEW_VERDICT: FAIL
FAIL 时紧接着用 "- " 列出缺口，每条一行。不要在分析正文里写 REVIEW_VERDICT 示例。
EOF
}

run_review() {
  local review_log="$LOG_DIR/daily-fix-$ID-review-$(date +%Y%m%d-%H%M%S).log"
  echo "🔎 独立审核 agent 对照完成标准审 diff（只读，日志：$review_log）..."
  build_review_prompt | invoke_review_engine 2>&1 | tee -a "$RUN_LOG" | tee "$review_log"
  agent_apply_review_verdict "$review_log" "审核未列出具体缺口，请对照 docs/backlog.md 中 ### $ID 契约自行补全。"
}

run_qa_gate() {
  echo "🧪 执行质量门禁 ./scripts/qa-report.sh ..."
  if ./scripts/qa-report.sh 2>&1 | tee -a "$RUN_LOG"; then
    echo "✅ 质量门禁通过"
    return 0
  fi
  return 1
}

repair_after_gate() {
  echo "🔁 门禁未通过，发起第 $1 次返修..."
  EXTRA_INSTRUCTION="## 上一轮结果
你的改动没有通过质量门禁。以下是 docs/qa_report.md 中的失败详情，请定位并修复，不要回退已完成的功能改动：

$(sed -n '/## 2. 失败用例追踪/,/## 3. 上线准出门禁/p' "$PROJECT_ROOT/docs/qa_report.md")"
  run_agent
}

run_gate_with_repair() {
  agent_until_ok "$MAX_REPAIR" \
    "🚫 门禁连续未通过，已保留改动在分支 $WORK_BRANCH 供人工接手。" \
    run_qa_gate repair_after_gate
}

repair_after_review() {
  echo "🔁 按审核缺口发起第 $1 次返修..."
  EXTRA_INSTRUCTION="## 独立审核未通过——禁止把当前实现当成已完成
审核员对照 backlog 契约列出的缺口：

$REVIEW_GAPS

请补全实现、\`docs/test_cases.md\` 用例行与回归测试（it 标题含用例 ID）。不要修改 docs/backlog.md 或 docs/internal/，不要 git commit。"
  run_agent
  RUN_STAGE="qa"
  run_gate_with_repair || { RUN_REASON=qa_failed; RUN_QA=false; exit 1; }
  RUN_QA=true
  ensure_spec_synced_with_tests || die "返修后测试已改但 docs/test_cases.md 仍未同步，拒绝提交。"
}

# ------------------------------------------------------------------------------
# 4. 测试设计 → 修复 → 质量门禁 → 独立审核 →（失败时）有限次返修
# ------------------------------------------------------------------------------
run_spec_phase
run_agent

RUN_STAGE="qa"
run_gate_with_repair || { RUN_REASON=qa_failed; RUN_QA=false; exit 1; }
RUN_QA=true

git_sandbox_abandon_if_empty || exit 1

if ! ensure_spec_synced_with_tests; then
  echo "🚫 测试源码已改，但用例表不合格（${SPEC_FAIL_REASON:-missing}），回喂编码 agent..."
  EXTRA_INSTRUCTION="测试文件已改，但 docs/test_cases.md 的第 2–4 章用例表仍不合格（${SPEC_FAIL_REASON:-missing}）。请补表格中的用例 ID / 场景 / 预期结果，并让 it() 标题包含这些 ID。禁止改第 1 章。不要修改 docs/backlog.md 或 docs/internal/，不要 git commit。"
  run_agent
  RUN_STAGE="qa"
  run_gate_with_repair || { RUN_REASON=qa_failed; RUN_QA=false; exit 1; }
  RUN_QA=true
  ensure_spec_synced_with_tests || die "返修后仍未同步 docs/test_cases.md，拒绝提交。"
fi

if [ "$SKIP_REVIEW" = "1" ]; then
  echo "⚠️ 已跳过独立审核（--skip-review），完成标准未由第二 agent 核对。"
else
  if ! agent_until_ok "$MAX_REVIEW_REPAIR" \
    "🚫 审核未通过且返修次数用尽，拒绝提交。改动保留在 $WORK_BRANCH。" \
    run_review repair_after_review; then
    echo "   缺口："
    echo "$REVIEW_GAPS"
    RUN_STAGE="review"
    RUN_REASON=review_rejected
    exit 1
  fi
fi

echo ""
echo "================= 本次改动 ================="
git --no-pager diff --stat
echo "==========================================="
git --no-pager diff

# commit-msg 钩子按 type 校验正文；兜底信息必须与 ITEM_TYPE 一致
write_fallback_msg() {
  if [ "$ITEM_TYPE" = "feat" ]; then
    cat > "$MSG_FILE" <<EOF
feat(llm-pipeline): [$SOURCE_ID][$ID] $TASK_TEXT

【背景 (Background)】
- 公开待办队列登记项 $ID（来源 $SOURCE_ID）：$TASK_TEXT

【设计概述 (Design)】
- 完成标准见 docs/backlog.md 中 ### $ID 的契约冻结。

【变更内容 (Changes)】
- 由 scripts/automation/daily-fix.sh 驱动 $ENGINE 完成改动，已通过全栈质量门禁。

【测试与兼容性 (Testing & Compatibility)】
- 注意：agent 未按规范写出提交信息，本条为脚本兜底生成，建议人工补充细节。
EOF
  else
    cat > "$MSG_FILE" <<EOF
fix(llm-pipeline): [$SOURCE_ID][$ID] $TASK_TEXT

【问题现象 (Symptoms)】
- 公开待办队列登记项 $ID（来源 $SOURCE_ID）：$TASK_TEXT

【根因分析 (Root Cause)】
- 完成标准见 docs/backlog.md 中 ### $ID 的契约冻结。

【解决方案 (Solution)】
- 由 scripts/automation/daily-fix.sh 驱动 $ENGINE 完成改动，已通过全栈质量门禁。
- 注意：agent 未按规范写出提交信息，本条为脚本兜底生成，建议人工补充细节。
EOF
  fi
}

if ! git_sandbox_commit_msg_ok "$MSG_FILE"; then
  echo "⚠️ agent 给出的提交信息不符合 docs/git-commit-convention.md，改用脚本兜底模板。"
  write_fallback_msg
fi

echo ""
echo "📝 提交信息："
echo "-------------------------------------------"
cat "$MSG_FILE"
echo "-------------------------------------------"

git_sandbox_confirm "$ASSUME_YES" || { RUN_REASON=cancelled; exit 0; }

# ------------------------------------------------------------------------------
# 6. 回写队列（进 git）后提交
# ------------------------------------------------------------------------------
# 丢弃 agent 对队列表的改动；low→done，high→waiting_ack（旁路合入前禁止 done）。
QUEUE_REL="${BACKLOG_PATH#"$PROJECT_ROOT"/}"
if git cat-file -e "$BASE_BRANCH:$QUEUE_REL" 2>/dev/null; then
  git checkout "$BASE_BRANCH" -- "$QUEUE_REL"
fi
if [ -z "$(git_sandbox_list_paths | grep -v "^${QUEUE_REL}$" || true)" ]; then
  die "除队列文件外没有实现改动，拒绝提交。"
fi
PR_AS_DRAFT=0
if [ "$ITEM_RISK" = "high" ]; then
  backlog_writeback_waiting_ack "$ID" "$TASK_TEXT" "risk=high Draft"
  echo "📄 已将 $ID 在 $QUEUE_REL 标记为 waiting_ack（high 旁路，未写 done）"
  PR_AS_DRAFT=1
else
  backlog_writeback_done "$ID" "$TASK_TEXT" ""
  echo "📄 已将 $ID 在 $QUEUE_REL 标记为 done"
fi

RUN_STAGE="commit"
# 提交钩子失败（密钥扫描 / commit-msg / 钩子内 qa）必须记成明确 reason，避免落成 unknown 或 silently 丢记账。
COMMIT_OUT="$LOG_DIR/.daily-fix-commit-out"
set +e
git_sandbox_commit_all "$MSG_FILE" >"$COMMIT_OUT" 2>&1
commit_rc=$?
set -e
tee -a "$RUN_LOG" <"$COMMIT_OUT" >/dev/null || true
cat "$COMMIT_OUT"
if [ "$commit_rc" -ne 0 ]; then
  RUN_REASON="$(automation_classify_message "$(cat "$COMMIT_OUT")")"
  if [ "$RUN_REASON" = "unknown" ]; then
    RUN_REASON=commit_hook_failed
  fi
  exit 1
fi
if [ "$DO_PUSH" = "1" ]; then
  RUN_PR=true
fi
PLAN_FILE="$LOG_DIR/.daily-fix-test-plan"
printf '%s\n' '- [x] 推送前已执行 ./scripts/qa-report.sh 并通过' > "$PLAN_FILE"
git_sandbox_push_pr "$DO_PUSH" "$MSG_FILE" "" "$PR_AS_DRAFT" "$PLAN_FILE"
if [ "$ITEM_RISK" = "high" ] && [ "$DO_PUSH" = "1" ]; then
  RUN_REASON=waiting_ack
fi
