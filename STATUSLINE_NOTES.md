# Status line notes

This documents the Claude Code CLI status line scripts shipped in
`scripts/statusline-command.sh` (macOS/Linux) and
`scripts/statusline-command.ps1` (Windows) — installed into
`~/.claude/` per-machine, not run from inside this repo. They started as
one machine's personal config and were promoted into the repo so any user
setting up the MCP server's `check_checkpoint_cost` tool gets `live_cost`
on every OS, not just the machine they were first written on. See the
README's "MCP server" section for install steps end to end.

## Where it lives

- **Script:** `~/.claude/statusline-command.sh` (macOS/Linux) or
  `~/.claude/statusline-command.ps1` (Windows) — copied there from this
  repo's `scripts/` directory, not referenced in place, so it keeps
  working even if the repo is moved or deleted later.
- **Wiring:** `~/.claude/settings.json` → `statusLine.command`:
  - macOS/Linux: `"bash ~/.claude/statusline-command.sh"`
  - Windows: `"pwsh -NoProfile -File \"%USERPROFILE%\\.claude\\statusline-command.ps1\""`
- Both are user-level config, not project-level — they apply to every Claude
  Code session on that machine, not just this repo. (Project-level override
  would live at `.claude/settings.json` inside a given repo; none exists here.)

## Script body

The canonical, up-to-date script bodies live in the repo, not copy-pasted
into this doc where they'd drift out of sync:

- [`scripts/statusline-command.sh`](scripts/statusline-command.sh) — macOS/Linux (bash + jq + awk)
- [`scripts/statusline-command.ps1`](scripts/statusline-command.ps1) — Windows (PowerShell 7+)

Both scripts are functionally equivalent: same stdout format, same
`~/.claude/statusline-cost/<session_id>.json` side effect.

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
| `5h N% · 7d N%` | `.rate_limits.five_hour/seven_day.used_percentage` | Subscription plan quota. Claude Code sends `rate_limits` only to claude.ai Pro/Max/Ultra subscribers (or behind a gateway with a spend limit), and only after the session's first API response — so API-billed sessions never show this segment. `?` for a window that's missing. |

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
- `rate_limits.five_hour` / `rate_limits.seven_day` (`used_percentage` 0–100,
  `resets_at` Unix epoch seconds)
- `session_id`

## Live-cost side effect (aibaclaudeprompts integration)

Beyond printing to stdout, the script also writes
`~/.claude/statusline-cost/<session_id>.json` (atomically, via a `.tmp` file
+ `mv`) whenever `session_id` and at least one of `cost.total_cost_usd` /
`rate_limits` are present in that invocation's input:

```json
{"session_id": "<session_id>", "cost_usd": 1.2345,
 "rate_limits": {"five_hour": {"used_percentage": 23.5, "resets_at": 1738425600},
                 "seven_day": {"used_percentage": 41.2, "resets_at": 1738857600}},
 "updated_at": "2026-07-20T14:11:06Z"}
```

`rate_limits` is copied verbatim from Claude Code's input (`null` for API
billing). The backend reads it back as `check_subscription_usage`'s
`live_quota` (and the Spend tab's "Live plan quota" card in Subscription
mode) via `_statusline_live_quota_for_session` — the automatic counterpart
of the "Current session / Current week" bars in a subscriber's `/usage`
screen, no paste needed. Older script copies that only wrote `cost_usd`
keep working; `live_quota` is just `null` for them.

This exists because `aibaclaudeprompts`' MCP `check_checkpoint_cost` tool
(`backend/app.py`, `_statusline_live_cost_for_session`) previously had no
way to answer "what's my current cost" with anything better than Claude
Code's end-of-session `~/.claude.json` checkpoint (which lags a
still-running session). Since this script already re-renders after every
assistant message with the live `cost.total_cost_usd`, persisting that
value as a side effect turns it into the freshest on-disk cost figure
Claude Code produces anywhere — the tool reads it back as `live_cost`.

This file is machine-specific: it only exists on machines where one of
these two scripts is installed as the active `statusLine.command`, and
only updates while the statusline is actually firing (so it goes stale,
but never disappears, once a session ends). No cleanup job removes old
sessions' files — consistent with this repo's other Claude Code state
directories (`~/.claude/backups/`, etc.) that also accumulate without
pruning.

Fields available but *not* currently used by this script: `cost.total_duration_ms`,
`cost.total_api_duration_ms`, `cost.total_lines_added/removed`,
`rate_limits.spend_limit` (gateway users), `exceeds_200k_tokens`,
`effort.level`, `thinking.enabled`, git/PR/worktree info, etc. — see the docs
page for the full list if extending this.

## Manual test

**macOS/Linux:**

```bash
echo '{"workspace":{"current_dir":"/home/robert/aish_proj/aibaclaudeprompts"},"model":{"display_name":"Sonnet 5"},"context_window":{"used_percentage":42},"cost":{"total_cost_usd":1.2345},"session_id":"test-session"}' \
  | bash ~/.claude/statusline-command.sh
```

**Windows (PowerShell):**

```powershell
'{"workspace":{"current_dir":"C:\\Users\\me\\aibaclaudeprompts"},"model":{"display_name":"Sonnet 5"},"context_window":{"used_percentage":42},"cost":{"total_cost_usd":1.2345},"session_id":"test-session"}' |
  pwsh -NoProfile -File "$HOME\.claude\statusline-command.ps1"
```

Expected either way: `user@host:~/aish_proj/aibaclaudeprompts | Sonnet 5 | Ctx [████░░░░░░] 42% | $1.23`
(colors as ANSI escapes, won't render as color when piped to a file/non-tty),
plus a `test-session.json` file written under `~/.claude/statusline-cost/`.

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
