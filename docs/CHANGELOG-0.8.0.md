# Changelog — 0.8.0

## Subscription usage tracking alongside API cost

Previously the app only understood pay-as-you-go `/cost` billing. Users
on a Claude Pro/Max subscription had no way to track spend, since their
sessions never produce a meaningful `/cost` total. This release adds a
second, parallel tracking signal so both kinds of users get a real total.

- **New sidecar captures** for `/usage` and `/status`
  (`utils/claude_save_prompt_usage.py`, `utils/claude_save_prompt_status.py`),
  saved and parsed the same way as `/cost` — same filename convention,
  same `Saved at:` UTC header.
- **Same cumulative delta/reset accounting as `/cost`.** `/usage`'s
  "Total cost" line accrues cumulatively within a session exactly like
  `/cost`'s, so `_cumulative_usage_cost_for_session` reuses the existing
  `_enrich_with_cumulative` delta-within-segment/full-after-reset logic
  and the existing `parse_total_from_cost_file` /
  `parse_segment_reset_from_cost_file` parsers — no usage-specific parsing
  needed.
- **Combined totals everywhere.** Session, session-list, and project-list
  spend totals now sum the API cost segment and the subscription (notional)
  segment together, so a user who moves between a subscription and API
  billing (or uses both) sees one honest number instead of two disjoint
  ones.
- **Per-user tracking-mode preference** (`GET`/`PUT /settings`, persisted
  to `~/.claude/aibaclaudeprompts.json`) lets the UI foreground whichever
  of "API" or "Subscription" the user actually pays for, with a toggle in
  the Spend tab (icon + title + description cards) instead of a plain pill
  switch.
- **Claude Code `/status` capture** feeds session metadata (version,
  model, MCP servers) into the Overview tab.

## Clickable file-path previews across session tabs

Every place the app shows a saved sidecar's path used to be plain,
non-interactive text (and in the Spend history list, only the bare
filename was shown, not the full path). Both are now fixed with one
reusable piece:

- **`FilePathLink`** (`frontend/src/components/FileContentModal.tsx`) —
  a self-contained clickable, underlined path that owns its own modal.
  Clicking it fetches the file via the existing sandboxed `GET
  /files/read` endpoint and shows the content in a popup, with no modal
  state to thread through the calling screen.
- **Full paths, not just names**, in the Spend/Usage history cards
  (`CostLikeHistoryCard`), matching what the Prompts/Context saved-file
  lists already showed.
- **Wired into every tab that references a sidecar file**: Prompts and
  Context's saved-file lists, Spend's "Latest spend" summary (both API
  and Subscription modes) and history rows, and — new in this release —
  the Overview tab's "Source files" card (session `.jsonl`, latest
  `/cost`, latest `/context`), via an optional `path` prop on the shared
  `KV` helper.

## Notes

- Version bumped consistently across all canonical locations (`.env`,
  `frontend/package.json`, `frontend/app.json`, the backend `APP_VERSION`
  default, and the README Docker-tag pin).
