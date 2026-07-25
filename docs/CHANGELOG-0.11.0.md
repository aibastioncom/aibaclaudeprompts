# Changelog — 0.11.0

## `/aibastion:save_cost` auto-saves a baseline when run with no paste

`/aibastion:save_cost` previously always required a manual `/cost` paste
as its argument. It now supports two modes in one command:

- **Given a paste** (unchanged): calls `save_cost` with that raw text,
  same `segment_reset`/`allow_duplicate_total` guidance as before.
- **Given nothing**: no longer asks you to go run `/cost` and paste it
  back. Instead it calls `check_checkpoint_cost` itself, prefers
  `live_cost` (the statusline hook's live number) and falls back to
  `recorded_checkpoint.last_cost`, formats whichever it finds as
  `Total cost: $X.XX`, and saves that straight through `save_cost` —
  reusing the exact `session_id` `check_checkpoint_cost` already
  resolved so the two calls can't disagree about "current session." If
  neither signal is available yet, it says so plainly instead of
  fabricating a total.

An earlier iteration of this shipped as a separate command,
`/aibastion:save_checkpoint_cost`, composing the same two tools. It's
been retired in favor of folding the behavior into `save_cost` directly
— one command to reach for instead of two, and the underlying MCP tool
signatures (`save_cost`, `check_checkpoint_cost`) are unchanged either
way.

## Command docs reorganized into groups

`README.md`'s "Custom commands" section and `MCP.md`'s command-to-tool
table were a single flat list/table of all 8 `/aibastion:*` commands.
Both are now grouped by what they do — **Cost ($)**, **Context**,
**Subscription usage**, **Listing** — matching the grouping CLAUDE.md
already uses for the underlying tools. No commands were renamed; this
is a readability change only.

## Notes

- Version bumped consistently across all canonical locations (`.env`,
  `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin).
