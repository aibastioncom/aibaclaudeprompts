# Changelog — 0.15.0

## Repository moved to GitHub

The main repo is now `github.com/aibastioncom/aibaclaudeprompts`. The
old GitLab project is a read-only archive. `README.md`, `MCP.md` and
`aibastion-plugin/.claude-plugin/plugin.json` point at GitHub; older
changelogs keep their historical GitLab URLs. The Docker Hub image
name is unchanged (`aibastion/aibaclaudeprompts`).

## Plugin commands: a billing-mode × action grid

The six overlapping cost/usage slash commands were confusing, so the
`aibastion` plugin now exposes a 2×2 grid:

| | Save | Read |
|---|---|---|
| **API billing** | `/aibastion:api_save` (→ `save_cost`) | `/aibastion:api_read` (→ `check_checkpoint_cost` + `check_saved_cost`) |
| **Subscription** | `/aibastion:subscription_save` (→ `save_subscription_usage`) | `/aibastion:subscription_read` (→ `check_subscription_usage` + `check_saved_cost`) |

- Removed commands: `check_saved_cost`, `check_checkpoint_cost`,
  `check_subscription_usage`, `save_cost`. The MCP **tool** names are
  unchanged.
- Docs now install the plugin from a clone via a symlink/junction
  instead of `cp -r` (copies went stale on pull and re-running `cp`
  nested a second copy, keeping old command names alive). Added
  marketplace update commands and a troubleshooting entry for stale
  command names.

## Subscription support

- **New MCP tool `save_subscription_usage`** — saves a `/usage` paste
  as a usage sidecar or, with no paste, synthesizes the capture from
  the live statusline quota (`_usage_text_from_live_statusline`).
  Guarded by `_mcp_detect_duplicate_total(..., kind="usage")` like
  `save_cost`.
- **Live plan quota** — the statusline scripts
  (`scripts/statusline-command.sh` / `.ps1`) also write Claude Code's
  `rate_limits` into `~/.claude/statusline-cost/<session_id>.json`.
  `_statusline_live_quota_for_session` reads it back as `live_quota`
  (5-hour / 7-day used % + `resets_at`) on `GET /sessions/{id}/usage`
  and `check_subscription_usage`. The session detail screen gains a
  "Live plan quota" card.
- **`/cost` is an alias of `/usage`** in current Claude Code. Cost
  parsing (`cost_mod.COST_LINE_RE`, the combined script's
  `RAW_COST_RE`) accepts both `Total cost:` and `Estimated cost:`; the
  UI paste classifier routes by the plan-quota block, not by command
  name.
- **Staleness counts `/usage` saves.** `_compute_cost_staleness` uses
  the newer of the latest `_cost_` and `_usage_` sidecar, so a
  subscription-only session with a fresh `/usage` capture is no longer
  flagged `cost_missing` / `cost_stale`.

## Forked / same-named sessions counted once

Sidecars are keyed by session *name*, so a session Claude Code
continued under a new id (`continued-in` record) or a title-only stub
`.jsonl` read the same cost files as the original and was
double-counted in project totals.

- `_cost_groups` picks one owner per name group (has messages, newest
  mtime); `_project_cost_rollup` sums owners only.
- `_annotate_session_links` (sessions list, export, report) blanks
  `cost`/`usage` on non-owners and sets `cost_counted_in`, plus
  `continued_in` / `continued_from` / `is_stub`.
- UI: clickable fork / shared-cost pills (`SessionLinkPill`) in the
  sessions list, and a "Forked session" card in the session view
  linking to the original, the continuation and the cost owner.

## Prompt lists: keep pasted prompts, drop subagent hand-backs

- Prompts made entirely of pasted text start with a `<pasted_content>`
  tag and were discarded by the `<` system-block filter — they're now
  unwrapped and kept.
- Subagent hand-back reports (`isMeta`, `origin.kind = peer`) were
  shown as user prompts — they're now skipped.
- Both rules live in `finder.prompt_text_from_record`, used by
  `extract_user_prompts` and `_count_user_prompts_after`, so the
  stale-cost prompt count matches the prompt list.

## Notes

- Version bumped in `.env` (`VERSION`, `EXPO_PUBLIC_VERSION`),
  `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default and the README Docker links/pin.
- Includes the 0.14.0 `mcp>=1.28,<2` pin hotfix.
