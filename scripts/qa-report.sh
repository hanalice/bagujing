#!/usr/bin/env bash
# ==============================================================================
# 脚本名称: qa-report.sh
# 脚本作用: 全栈测试一键聚合执行并生成本地 docs/qa_report.md（该文件已 gitignore）
# 使用方式: ./scripts/qa-report.sh
# CI=true 时跳过依赖本机 sqlite 的数据库诊断（GitHub Actions 会自动设置 CI）
# ==============================================================================

set -u

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

TEMP_DIR="$(mktemp -d /tmp/qa-report-XXXXXX)"
TEMP_JSON="$TEMP_DIR/results.json"

cleanup() {
  rm -rf "$TEMP_DIR"
}
trap cleanup EXIT

echo "========================================================"
echo "🧪 [QA Automation] 开始执行全栈测试套件与质量校验..."
echo "========================================================"

# 1. 运行后端核心单测
echo -n "⚙️ [1/6] 正在运行后端单元测试 (backend npm test)... "
BE_OUT_FILE="$TEMP_DIR/be_out.txt"
set +e
(cd "$PROJECT_ROOT/backend" && npm test) > "$BE_OUT_FILE" 2>&1
BE_CODE=$?
set -e

if [ $BE_CODE -eq 0 ]; then
  echo "✅ PASS"
else
  echo "❌ FAIL (退出码: $BE_CODE)"
fi

# 2. 运行后端 ESLint（仅 error 导致非 0；warning 不拦截）
echo -n "🔍 [2/6] 正在运行后端静态检查 (backend npm run lint)... "
BE_LINT_OUT_FILE="$TEMP_DIR/be_lint_out.txt"
set +e
(cd "$PROJECT_ROOT/backend" && npm run lint) > "$BE_LINT_OUT_FILE" 2>&1
BE_LINT_CODE=$?
set -e

if [ $BE_LINT_CODE -eq 0 ]; then
  echo "✅ PASS"
else
  echo "❌ FAIL (退出码: $BE_LINT_CODE)"
fi

# Playwright 浏览器二进制在 ~/.cache/ms-playwright，不在 frontend/node_modules。
# Cursor Agent 沙箱会注入 PLAYWRIGHT_BROWSERS_PATH=/tmp/cursor-sandbox-cache/...（空目录），
# 导致 chrome-headless-shell 找不到。门禁必须改回本机已安装目录。
pin_playwright_browsers() {
  local default_dir="${HOME}/.cache/ms-playwright"
  case "${PLAYWRIGHT_BROWSERS_PATH:-}" in
    *cursor-sandbox-cache*|/tmp/*)
      if [ -d "$default_dir" ]; then
        export PLAYWRIGHT_BROWSERS_PATH="$default_dir"
      else
        unset PLAYWRIGHT_BROWSERS_PATH
      fi
      ;;
  esac
}

# 3. 运行前端单元测试 + E2E
echo -n "🎨 [3/6] 正在运行前端单元测试 (frontend npm test)... "
FE_OUT_FILE="$TEMP_DIR/fe_out.txt"
set +e
pin_playwright_browsers
(cd "$PROJECT_ROOT/frontend" && npm test) > "$FE_OUT_FILE" 2>&1
FE_CODE=$?
set -e

if [ $FE_CODE -eq 0 ]; then
  echo "✅ PASS"
else
  # 如果仅是因为 vitest 未安装，给出友好提示
  if grep -q "vitest: not found" "$FE_OUT_FILE"; then
    echo "⚪ SKIPPED (Vitest 未安装)"
  else
    echo "❌ FAIL (退出码: $FE_CODE)"
  fi
fi

# 4. 运行数据库完整性校验（CI 无本机 sqlite，跳过且不阻断门禁）
echo -n "🗄️ [4/6] 正在运行 SQLite 数据库完整性排查... "
DB_OUT_FILE="$TEMP_DIR/db_out.txt"
if [ "${CI:-}" = "true" ]; then
  echo "QA_DB_VERIFY_SKIPPED" > "$DB_OUT_FILE"
  DB_CODE=0
  echo "⚪ SKIPPED (CI 不依赖本机 sqlite)"
else
  set +e
  (cd "$PROJECT_ROOT/backend" && node scripts/verify-db.js) > "$DB_OUT_FILE" 2>&1
  DB_CODE=$?
  set -e

  if [ $DB_CODE -eq 0 ]; then
    echo "✅ PASS"
  else
    echo "❌ FAIL (退出码: $DB_CODE)"
  fi
fi

# 5. 采集后端行覆盖率（E14 采集；E15：历史 Lines 门槛由 format-qa-report.js 统一裁决）
echo -n "📈 [5/6] 正在采集后端行覆盖率 (backend npm run test:coverage)... "
BE_COV_OUT_FILE="$TEMP_DIR/be_cov_out.txt"
set +e
(cd "$PROJECT_ROOT/backend" && npm run test:coverage) > "$BE_COV_OUT_FILE" 2>&1
BE_COV_CODE=$?
set -e

if [ $BE_COV_CODE -eq 0 ]; then
  echo "✅ PASS"
else
  echo "❌ FAIL (退出码: $BE_COV_CODE)"
fi

# 6. 采集前端 Vitest 行覆盖率（不含 e2e；不复用 npm test）
echo -n "📈 [6/6] 正在采集前端行覆盖率 (frontend npm run test:coverage)... "
FE_COV_OUT_FILE="$TEMP_DIR/fe_cov_out.txt"
set +e
(cd "$PROJECT_ROOT/frontend" && npm run test:coverage) > "$FE_COV_OUT_FILE" 2>&1
FE_COV_CODE=$?
set -e

if [ $FE_COV_CODE -eq 0 ]; then
  echo "✅ PASS"
else
  echo "❌ FAIL (退出码: $FE_COV_CODE)"
fi

# 7. 组装临时 JSON 数据并调用生成器
node -e "
const fs = require('fs');
const payload = {
  backendCode: $BE_CODE,
  backendOutput: fs.readFileSync('$BE_OUT_FILE', 'utf8'),
  backendLintCode: $BE_LINT_CODE,
  backendLintOutput: fs.readFileSync('$BE_LINT_OUT_FILE', 'utf8'),
  frontendCode: $FE_CODE,
  frontendOutput: fs.readFileSync('$FE_OUT_FILE', 'utf8'),
  dbCode: $DB_CODE,
  dbOutput: fs.readFileSync('$DB_OUT_FILE', 'utf8'),
  backendCoverageCode: $BE_COV_CODE,
  backendCoverageOutput: fs.readFileSync('$BE_COV_OUT_FILE', 'utf8'),
  frontendCoverageCode: $FE_COV_CODE,
  frontendCoverageOutput: fs.readFileSync('$FE_COV_OUT_FILE', 'utf8'),
};
fs.writeFileSync('$TEMP_JSON', JSON.stringify(payload));
"

# 8. 调用格式化解析器生成 docs/qa_report.md（其退出码即为质量门禁裁决）
set +e
node "$PROJECT_ROOT/scripts/format-qa-report.js" "$TEMP_JSON"
GATE_CODE=$?
set -e

echo "========================================================"
if [ $GATE_CODE -eq 0 ]; then
  echo "🎉 全栈 QA 测试流程执行完毕！"
else
  echo "🚫 全栈 QA 未通过质量门禁（如需强行放行：QA_GATE=off git commit ...）"
fi
echo "========================================================"

exit $GATE_CODE
