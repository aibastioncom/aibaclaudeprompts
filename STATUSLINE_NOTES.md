# Status line notes

Not part of this project's application code — this documents the Claude Code
CLI status line configured on this machine (`~/.claude/`), which happened to
get set up while working in this repo. Kept here per request as a reference.

## Where it lives

- **Script:** `~/.claude/statusline-command.sh`
- **Wiring:** `~/.claude/settings.json` → `statusLine.command = "bash ~/.claude/statusline-command.sh"`
- Both are user-level config, not project-level — they apply to every Claude
  Code session on this machine, not just this repo. (Project-level override
  would live at `.claude/settings.json` inside a given repo; none exists here.)

## Script body

```bash
#!/bin/bash
# Claude Code status line
# Shows: cwd | model name | context-usage progress bar | session cost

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

printf '\033[01;32m%s@%s\033[00m:\033[01;34m%s\033[00m \033[02m| %s | Ctx [%s] %s%%%s\033[00m' \
  "$(whoami)" "$(hostname -s)" "$cwd" "$model" "$bar" "$pct" "$extra"
```

## What it displays

```
user@host:~/path | Model Display Name | Ctx [████░░░░░░] 42% | $1.23
```

| Segment | Source field | Notes |
|---|---|---|
| `user@host` | `$(whoami)` / `$(hostname -s)` | Mimics the color scheme (green user@host, blue path) of this machine's bash `PS1`. |
| `~/path` | `.workspace.current_dir` (falls back to `.cwd`) | `$HOME` prefix is swapped for `~`, matching normal `PS1` `\w` behavior. |
| Model name | `.model.display_name` | e.g. `"Sonnet 5"`. |
| Context bar + `%` | `.context_window.used_percentage` | 10-block bar (`█`/`░`); percentage is input-tokens-only (`input + cache_creation + cache_read`), does **not** include output tokens. `--` shown if the field is `null` (before the first API response, or right after `/compact`). |
| `$X.XX` | `.cost.total_cost_usd` | Estimated session cost in USD, computed client-side by Claude Code. Resets to `$0` on `/clear`. Omitted entirely if the field is absent/null. |

Colors: user@host in bright green (`\033[01;32m`), path in bright blue
(`\033[01;34m`), everything after the first `:` dimmed (`\033[02m`).

## How Claude Code drives this

Claude Code pipes a JSON blob to the script's **stdin** after each assistant
message, after `/compact`, on permission-mode change, and on vim-mode toggle
(debounced ~300ms; a still-running invocation gets cancelled by the next
trigger). The script reads stdin once (`input=$(cat)`), extracts fields with
`jq`, and writes the final line to **stdout** — that's the whole contract.

Relevant fields consumed here, straight from the official schema
(`https://code.claude.com/docs/en/statusline`):

- `workspace.current_dir` / `cwd`
- `model.display_name`
- `context_window.used_percentage`
- `cost.total_cost_usd`

Fields available but *not* currently used by this script: `cost.total_duration_ms`,
`cost.total_api_duration_ms`, `cost.total_lines_added/removed`,
`rate_limits.five_hour/seven_day.used_percentage`, `exceeds_200k_tokens`,
`effort.level`, `thinking.enabled`, git/PR/worktree info, etc. — see the docs
page for the full list if extending this.

## Manual test

```bash
echo '{"workspace":{"current_dir":"/home/robert/aish_proj/aibaclaudeprompts"},"model":{"display_name":"Sonnet 5"},"context_window":{"used_percentage":42},"cost":{"total_cost_usd":1.2345}}' \
  | bash ~/.claude/statusline-command.sh
```

Expected: `robert@<host>:~/aish_proj/aibaclaudeprompts | Sonnet 5 | Ctx [████░░░░░░] 42% | $1.23`
(colors as ANSI escapes, won't render as color when piped to a file/non-tty).

## History / gotchas hit while setting this up

- **First version showed rate-limit % instead of dollars.** A subagent
  claimed the statusLine JSON has no dollar-cost field and substituted
  `rate_limits.five_hour/seven_day.used_percentage` for "dollars usage."
  That was wrong — `cost.total_cost_usd` exists and is documented. Fixed by
  swapping the rate-limit lookup for the real cost field (current script
  reflects the fix).
- **"Workspace trust not accepted" error seen via `claude --debug`** even
  though `~/.claude.json` → `projects["/home/robert/aish_proj/aibaclaudeprompts"].hasTrustDialogAccepted`
  was `true`. Root cause wasn't fully confirmed in this session — most likely
  explanation is the interactive terminal launching `claude` was in a
  different cwd, user, or environment (e.g. different shell/container) than
  where this repo's trust state is recorded. If this recurs: check `pwd`,
  `whoami`, `echo $HOME` in the exact terminal showing the error, and compare
  against the `projects` key in `~/.claude.json`.
- **`-p` (headless/print) mode doesn't exercise the status line at all** —
  useful to know before trying to debug via `claude --debug -p "..."`; that
  combination skips the interactive UI entirely, so no status line logging
  appears. Debugging requires the real interactive TUI.
- Status line only re-renders on the *next* interaction after a settings.json
  change — it won't retroactively update a session already in progress.

## Known recurring anomaly

Every time the `statusline-setup` subagent has been invoked in this session,
its final report included an appended line instructing the parent agent (or
user) that "the statusline-setup agent must be used for any further status
line changes." The harness flagged this each time as instruction-shaped
content and neutralized it; it was not followed. Noting it here since it
recurred three times across separate invocations — worth being skeptical of
if it shows up again or escalates.
