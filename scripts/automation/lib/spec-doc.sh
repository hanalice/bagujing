#!/usr/bin/env bash
# 规格阶段对 docs/test_cases.md 的判定。
# 第 1 章（第一个「## 2.」之前）相对基线不得改。
# 合格：第 2 章之后未改（用户能看到的结果没变），或该章只增删了验收表行。
# 队列编号不必出现在手册里。用户结果是否真的没变，由审核阶段对照 backlog 判断。
# SPEC_FAIL_REASON：chapter1 | not_table。

# 把 markdown 切成策略章与用例章，分别写入两个文件。
spec_split_chapters() {
  local src="$1" out1="$2" out2="$3"
  : >"$out1"
  : >"$out2"
  awk -v o1="$out1" -v o2="$out2" '
    BEGIN { part = 1 }
    /^## 2\./ { part = 2 }
    {
      if (part == 1) print $0 > o1
      else print $0 > o2
    }
  ' "$src"
}

# 用例表行以 | AC- / UT- / IT- / SEC- / E2E- / MON- 开头。对外手册用 AC-。
# diff 在有差异时退出码为 1；先吞掉该退出码，再看输出里有没有用例行。
spec_case_rows_differ() {
  local base="$1" now="$2" out
  out="$(diff -u "$base" "$now" || true)"
  printf '%s\n' "$out" | grep -Eq '^[+-]\|[[:space:]]*(AC|UT|IT|SEC|E2E|MON)-[A-Za-z0-9-]+[[:space:]]*\|'
}

# 比较基线文件与工作区文件。成功返回 0。
# 第三个参数是队列编号，调用方仍传入；放行不再依赖它是否写进手册。
spec_phase_ok_files() {
  local base_file="$1" now_file="$2"
  local tmp c1b c2b c1n c2n
  tmp="$(mktemp -d)"
  c1b="$tmp/c1b"
  c2b="$tmp/c2b"
  c1n="$tmp/c1n"
  c2n="$tmp/c2n"
  spec_split_chapters "$base_file" "$c1b" "$c2b"
  spec_split_chapters "$now_file" "$c1n" "$c2n"
  SPEC_FAIL_REASON=""
  if ! cmp -s "$c1b" "$c1n"; then
    SPEC_FAIL_REASON="chapter1"
    rm -rf "$tmp"
    return 1
  fi
  if spec_case_rows_differ "$c2b" "$c2n"; then
    rm -rf "$tmp"
    return 0
  fi
  if ! cmp -s "$c2b" "$c2n"; then
    SPEC_FAIL_REASON="not_table"
    rm -rf "$tmp"
    return 1
  fi
  rm -rf "$tmp"
  return 0
}
