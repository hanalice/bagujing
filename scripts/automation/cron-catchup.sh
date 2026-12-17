#!/usr/bin/env bash
# WSL 开机补跑（@reboot）：开机晚于计划槽位时，补上当天日修与本周周扫。
# 替代 Windows 任务计划的 StartWhenAvailable；两个 cron 入口自带 flock，重复调用安全。
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1090
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG_DIR="$PROJECT_ROOT/logs"

# 等网络 / DNS / gh 凭据就绪（daily-fix-cron 内部还有 fetch 重试兜底）
sleep 90

# 日修：已过 10:07 且今天没有日修日志 → 补跑
if [ "$(date +%H%M)" -ge 1007 ] && ! ls "$LOG_DIR"/daily-fix-cron-"$(date +%Y%m%d)"-*.log >/dev/null 2>&1; then
  echo "[catchup] $(date -Iseconds) 补跑今日日修"
  "$PROJECT_ROOT/scripts/automation/daily-fix-cron.sh" || true
fi

# 周扫：上一个周日 21:07 已过，且没有新于该槽位的周扫日志 → 补跑
slot_ts="$(date -d 'last sunday 21:07' +%s)"
now_ts="$(date +%s)"
if [ "$slot_ts" -le "$now_ts" ]; then
  newest="$(find "$LOG_DIR" -maxdepth 1 -name 'weekly-scan-cron-*.log' -printf '%T@\n' 2>/dev/null | sort -rn | head -1 || true)"
  if [ -z "$newest" ] || [ "${newest%.*}" -lt "$slot_ts" ]; then
    echo "[catchup] $(date -Iseconds) 本周周扫缺失，补跑"
    "$PROJECT_ROOT/scripts/automation/weekly-scan-cron.sh" || true
  fi
fi
