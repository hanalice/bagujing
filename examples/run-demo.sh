#!/usr/bin/env bash
# 一键初始化离线 Demo 数据库并支持以 DEMO_MODE=true 启动前后端
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

DEMO_DB="$REPO_ROOT/backend/db/bagujing.demo.sqlite3"
IMPORT_SCRIPT="$REPO_ROOT/backend/scripts/import-ndjson-to-sqlite.js"
CATEGORIES_FILE="$SCRIPT_DIR/data/categories.ndjson"
PROBLEMS_FILE="$SCRIPT_DIR/data/problems.ndjson"
DETAILS_FILE="$SCRIPT_DIR/data/problem-detail.ndjson"

IMPORT_ONLY=false
RESEED=false

for arg in "$@"; do
  case "$arg" in
    --import-only)
      IMPORT_ONLY=true
      ;;
    --reseed|--init)
      RESEED=true
      ;;
    -h|--help)
      cat <<EOF
用法: bash examples/run-demo.sh [选项]

选项:
  --import-only   仅导入脱敏样例到 backend/db/bagujing.demo.sqlite3 并打印启动命令
  --reseed        强制重建 Demo 数据库（不会触碰 bagujing.dev.sqlite3）
  -h, --help      显示帮助信息
EOF
      exit 0
      ;;
    *)
      echo "未知参数: $arg" >&2
      exit 1
      ;;
  esac
done

IMPORT_ARGS=(
  --db "$DEMO_DB"
  --categories "$CATEGORIES_FILE"
  --problems "$PROBLEMS_FILE"
  --details "$DETAILS_FILE"
)

if [[ "$RESEED" == "true" ]]; then
  IMPORT_ARGS+=(--init)
fi

echo "==> 正在准备离线 Demo 数据库: $DEMO_DB"
node "$IMPORT_SCRIPT" "${IMPORT_ARGS[@]}"

DEMO_ACCESS_CODE="${DEMO_ACCESS_CODE:-$(node -e "console.log(require('crypto').randomBytes(6).toString('hex'))")}"

cat <<EOF

============================================================
  八股精 (bagujing) 离线 Demo 模式已就绪
  Demo 数据库 : backend/db/bagujing.demo.sqlite3
  体验账号     : demo / $DEMO_ACCESS_CODE
  AI 能力     : DEMO_MODE=true（无需 OPENAI_API_KEY，返回 Mock Markdown）
============================================================
EOF

if [[ "$IMPORT_ONLY" == "true" ]]; then
  cat <<EOF

手动启动命令：
  # 终端 1：启动后端（端口 3000）
  cd "$REPO_ROOT/backend" && DEMO_MODE=true DEMO_ACCESS_CODE="$DEMO_ACCESS_CODE" ENABLE_SQLITE=true SQLITE_DB="$DEMO_DB" npm start

  # 终端 2：启动前端（端口 5173）
  cd "$REPO_ROOT/frontend" && VITE_DEMO_ACCESS_CODE="$DEMO_ACCESS_CODE" npm run dev
EOF
  exit 0
fi

BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
  echo ""
  echo "==> 正在停止 Demo 服务..."
  if [[ -n "$FRONTEND_PID" ]] && kill -0 "$FRONTEND_PID" 2>/dev/null; then
    kill "$FRONTEND_PID" 2>/dev/null || true
  fi
  if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "==> 启动后端 (DEMO_MODE=true, 端口 3000)..."
(
  cd "$REPO_ROOT/backend"
  DEMO_MODE=true DEMO_ACCESS_CODE="$DEMO_ACCESS_CODE" ENABLE_SQLITE=true SQLITE_DB="$DEMO_DB" npm start
) &
BACKEND_PID=$!

echo "==> 启动前端 (Vite dev server)..."
(
  cd "$REPO_ROOT/frontend"
  VITE_DEMO_ACCESS_CODE="$DEMO_ACCESS_CODE" npm run dev
) &
FRONTEND_PID=$!

wait "$BACKEND_PID" "$FRONTEND_PID"
