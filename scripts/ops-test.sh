#!/usr/bin/env bash
# 运维工具回归。离线夹具，不进入 backend/frontend 的 npm test，也不写入 qa_report 的产品用例计数。
# 用法（仓库根目录）：./scripts/ops-test.sh

set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

echo "运维工具回归（tests/ops，不计入产品 npm test）"
mapfile -t files < <(find tests/ops -name '*.test.js' | sort)
if [ "${#files[@]}" -eq 0 ]; then
  echo "tests/ops 下没有 *.test.js" >&2
  exit 1
fi
node --test "${files[@]}"
