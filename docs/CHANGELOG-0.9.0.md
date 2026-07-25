# Changelog — 0.9.0

## MCP server (local usage tools)

The backend now also mounts an MCP server (`FastMCP`, in-process on the
same FastAPI app — no separate service/port), so Claude Code itself (or
any MCP client) can check cost/context/usage or save a `/cost` paste
without going through the web UI.

- **8 tools**, split cleanly by concept — "cost" ($ spend) vs "usage"
  (subscription plan quota %), kept as separate tool names on purpose:
  `check_saved_cost`, `check_checkpoint_cost`, `check_total_cost`,
  `save_cost`, `list_projects`, `list_sessions`, `check_context`,
  `check_subscription_usage`. Every tool function reuses the existing
  route functions directly (no HTTP hop, no duplicated logic).
- **Mounted at `/mcp/mcp`** — deliberately not collapsed to a bare
  `/mcp`: Starlette's `Mount("/mcp")` requires a literal trailing `/` to
  match, so a bare request 307-redirects first, and `httpx` (the `mcp`
  SDK's client) doesn't follow redirects by default. `/mcp/mcp` matches
  directly with no redirect involved.
- **"Current session" resolved by recency, with an ambiguous-recency
  guard.** `_resolve_target_session` defaults an omitted `session_id` to
  the most recently modified session (optionally narrowed to a
  `project`) — but now refuses to guess when the top two candidates'
  mtimes are within ~30s of each other, raising instead of silently
  misattributing a read or, worse, a write to the wrong session. This
  closes a real incident: two concurrent Claude Code sessions in the
  same project, `save_cost` picked the wrong one.
- **`save_cost` refuses to save a duplicate total.** A save whose parsed
  total exactly matches the latest existing capture is blocked unless
  `segment_reset` or `allow_duplicate_total` is set — a cheap, strong
  signal that an agent is about to carry forward a stale figure instead
  of admitting there's nothing fresh to report. Also auto-detects a
  Claude Code process restart since the last MCP save (via
  `~/.claude.json`'s checkpoint) and forces `segment_reset` for it.
- **Provenance badge in the UI.** Cost captures saved through the MCP
  server are tagged `saved_via: "mcp"` in the sidecar file and shown with
  a small `MCP` badge next to "Latest spend" and in the cost history
  list, so it's visible at a glance which captures came from an agent
  versus a manual paste.

## Live cost from the status line, now cross-platform

`check_checkpoint_cost` answers "what's my cost right now" from two
automatic sources — Claude Code's own `~/.claude.json` checkpoint
(`recorded_checkpoint`, which only updates on session end/backgrounding),
and, new this release, a `live_cost` read from
`~/.claude/statusline-cost/<session_id>.json`. That file is written as a
side effect of Claude Code's status line re-rendering after every
assistant message — the only point Claude Code's true live in-process
cost counter ever lands on disk before a session ends.

- **`scripts/statusline-command.sh`** (macOS/Linux, bash+jq+awk) and
  **`scripts/statusline-command.ps1`** (Windows, PowerShell 7) — shipped
  in the repo so any user gets `live_cost` on any OS, not just the
  machine the script was first written on. Both render the same status
  line (cwd · model · context-usage bar · cost) and write the identical
  JSON side effect.
- **`STATUSLINE_NOTES.md`** documents the full field-by-field contract
  and a manual test for both scripts.

## Docs: MCP is local-only, for now

- **New `MCP.md`** — the full MCP guide (why it has to run on the same
  machine as Claude Code, first-time setup in 4 steps, tool reference,
  troubleshooting), split out of `README.md` so the README stays
  skimmable. `README.md`'s MCP section is now a short overview + one
  `claude mcp add` command + a link to `MCP.md`.
- MCP is documented as a **local-run-only** feature for now — not
  because Docker can't run it (most tools already work fine against the
  existing bind mounts), but because `live_cost` needs
  `~/.claude/statusline-cost/` too, and that mount isn't part of the
  documented/tested Docker setup yet.

## Also in this release

- **`scripts/my_usage.py`** — a small standalone CLI that prints the
  real $ cost Claude Code has checkpointed for the current project
  directory (from `~/.claude.json`), with the same live-status-line
  preference `check_checkpoint_cost` uses when JSON is piped to stdin.
- `docker_hub_deploy.py`'s printed `docker run` hint now includes the
  optional `~/.claude.json` read-only mount.
- Minor layout fixes bundled with the status line work: `Card` gained an
  optional `bodyStyle` prop so a card's body can opt into `flex: 1` for
  a scrolling `FlatList` inside a fixed-height ancestor (used by
  `ProjectsScreen`/`SessionsScreen`); the header's tagline text was
  removed.

## Notes

- Version bumped consistently across all canonical locations (`.env`,
  `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin).
