# Changelog — 0.12.0

## Export sessions to `.xlsx` / `.csv`, from the UI and from MCP

Every session across every project can now be exported as a single
spreadsheet — one row per session with project, session name/ID, cost,
cost-staleness, modified time, and subscription-usage cost/session%/
week%.

- **REST**: `GET /export/sessions.xlsx` and `GET /export/sessions.csv`,
  both driven by a shared `_export_session_rows()` (which reuses the same
  `_enrich_session` logic `/projects/{name}/sessions` already uses, so the
  numbers always match what the UI shows elsewhere) and a shared
  `_EXPORT_HEADERS` column order. The frontend's `ProjectsScreen` gained
  export buttons wired to these routes via two new `api.ts` methods.
- **MCP**: two new tools, `export_sessions_xlsx` and `export_sessions_csv`,
  for reaching the same export from an MCP client instead of the browser.
  Since this MCP server is documented as local-run-only, the natural
  equivalent of a browser download is writing straight to a path on the
  same machine: both tools take an optional `output_path` (an exact file
  path, or a directory to drop a timestamped file into) and default to
  `~/Downloads` (falling back to the home directory if that doesn't
  exist) via a new `_resolve_export_path` helper. Both return the path
  actually written and the row count.
- The `.xlsx` writer (`_build_sessions_workbook`) and `.csv` writer
  (`_write_sessions_csv`) are now shared functions used by both the REST
  routes and the MCP tools, so all four entry points produce identical
  output for the same underlying rows. Added `openpyxl` to
  `backend/requirements.txt` for the `.xlsx` side.

## "Show more" toggle for long prompts

`SessionDetailScreen`'s prompt list previously rendered every saved
prompt's full text inline, which made sessions with long prompts painful
to scroll through. Each prompt row (`PromptRow`) now measures its own
rendered height and, if it exceeds ~10 lines, collapses behind an
animated "▼ Show more" / "▲ Show less" toggle instead of always showing
the full text.

## Notes

- Version bumped consistently across all canonical locations (`.env`,
  `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin).
