#!/bin/bash
# Claude Code status line (macOS / Linux).
# Shows: cwd | model name | context-usage progress bar | session cost
#        [| 5h N% · 7d N% plan quota -- subscribers only]
#
# Setup:
#   cp scripts/statusline-command.sh ~/.claude/statusline-command.sh
#   chmod +x ~/.claude/statusline-command.sh
# then in ~/.claude/settings.json:
#   "statusLine": { "type": "command", "command": "bash ~/.claude/statusline-command.sh" }
#
# Requires: bash, jq, awk (all preinstalled on macOS/Linux).
#
# See ../STATUSLINE_NOTES.md for the full field reference and the
# live-cost side effect this writes for aibaclaudeprompts' MCP
# check_checkpoint_cost tool.

input=$(cat)

cwd=$(echo "$input" | jq -r '.workspace.current_dir // .cwd')
case "$cwd" in
  "$HOME"*) cwd="~${cwd#$HOME}" ;;
esac

model=$(echo "$input" | jq -r '.model.display_name')

used=$(echo "$input" | jq -r '.context_window.used_percentage // empty')
bar="░░░░░░░░░░"
pct="--"
if [ -n "$used" ]; then
  pct=$(printf '%.0f' "$used")
  bar=$(awk -v p="$used" 'BEGIN{
    f = int(p/10 + 0.5)
    if (f > 10) f = 10
    if (f < 0) f = 0
    s = ""
    for (i = 0; i < f; i++) s = s "█"
    for (i = f; i < 10; i++) s = s "░"
    print s
  }')
fi

cost=$(echo "$input" | jq -r '.cost.total_cost_usd // empty')
extra=""
if [ -n "$cost" ]; then
  extra=$(printf ' | $%.2f' "$cost")
fi

# Subscription plan quota (Pro/Max/Ultra only; absent for API billing and
# before the session's first API response). Epoch-second resets_at.
rate_limits=$(echo "$input" | jq -c '.rate_limits // empty')
five=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
seven=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')
fmt_pct() { if [ -n "$1" ]; then printf '%.0f%%' "$1"; else printf '?'; fi; }
if [ -n "$five" ] || [ -n "$seven" ]; then
  extra="$extra | 5h $(fmt_pct "$five") · 7d $(fmt_pct "$seven")"
fi

# Side effect consumed by aibaclaudeprompts' MCP check_checkpoint_cost tool
# (live_cost field) -- see ../STATUSLINE_NOTES.md. This is the only place
# Claude Code's live in-process cost ever lands on disk; it's otherwise
# only checkpointed to ~/.claude.json at session end/backgrounding.
session_id=$(echo "$input" | jq -r '.session_id // empty')
# rate_limits (subscribers only) rides along for check_subscription_usage's
# live_quota field -- null when Claude Code didn't send it.
if [ -n "$session_id" ] && { [ -n "$cost" ] || [ -n "$rate_limits" ]; }; then
  cost_dir="$HOME/.claude/statusline-cost"
  mkdir -p "$cost_dir"
  tmp="$cost_dir/.$session_id.json.tmp"
  jq -cn --arg sid "$session_id" --arg cost "$cost" \
    --argjson rl "${rate_limits:-null}" \
    --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    '{session_id:$sid, cost_usd:(if $cost == "" then null else ($cost|tonumber) end), rate_limits:$rl, updated_at:$ts}' \
    > "$tmp" && mv "$tmp" "$cost_dir/$session_id.json"
fi

printf '\033[01;32m%s@%s\033[00m:\033[01;34m%s\033[00m \033[02m| %s | Ctx [%s] %s%%%s\033[00m' \
  "$(whoami)" "$(hostname -s)" "$cwd" "$model" "$bar" "$pct" "$extra"
