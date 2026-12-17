#!/usr/bin/env bash
# 文档一致性核对。只读公开文档与对照源码，不进入 backend/frontend 的 npm test。
# 用法（仓库根目录）：./scripts/docs-test.sh

set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

echo "文档一致性核对（tests/docs，不计入产品 npm test）"
mapfile -t files < <(find tests/docs -name '*.test.js' | sort)
if [ "${#files[@]}" -eq 0 ]; then
  echo "tests/docs 下没有 *.test.js" >&2
  exit 1
fi
node --test "${files[@]}"
