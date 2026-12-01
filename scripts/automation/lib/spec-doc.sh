#!/usr/bin/env bash
# 规格阶段对 docs/test_cases.md 的判定。
# 第 1 章（第一个「## 2.」之前）相对基线不得改。
# 合格：第 2 章之后的用例表行有增删，或两章相对基线都没改且该章已出现当前 backlog ID。
# SPEC_FAIL_REASON：chapter1 | not_table | missing。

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

# backlog ID 按整词匹配，避免 E15 命中 E151。
spec_chapter_mentions_id() {
  local file="$1" id="$2"
  grep -E "(^|[^A-Z0-9])${id}([^0-9]|$)" "$file" >/dev/null 2>&1
}

# 用例表行以 | UT- / IT- / SEC- / E2E- / MON- 开头。
# diff 在有差异时退出码为 1；先吞掉该退出码，再看输出里有没有用例行。
spec_case_rows_differ() {
  local base="$1" now="$2" out
  out="$(diff -u "$base" "$now" || true)"
  printf '%s\n' "$out" | grep -Eq '^[+-]\|[[:space:]]*(UT|IT|SEC|E2E|MON)-[A-Za-z0-9-]+[[:space:]]*\|'
}

# 比较基线文件与工作区文件。成功返回 0。
spec_phase_ok_files() {
  local base_file="$1" now_file="$2" id="$3"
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
  if spec_chapter_mentions_id "$c2n" "$id"; then
    rm -rf "$tmp"
    return 0
  fi
  SPEC_FAIL_REASON="missing"
  rm -rf "$tmp"
  return 1
}
