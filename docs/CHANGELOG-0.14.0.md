# Changelog — 0.14.0

## "Generate report" config modal + comprehensive report endpoint

A new teal-accented **Generate report** button now sits in the Projects
screen header (next to the existing Excel / CSV exports). Clicking it
opens a config modal that lets the user choose what to put in a
customer-facing comprehensive report, then previews the result before
the download.

### UI — the modal

- **Trigger button** (Projects screen, header right):
  - Teal `report` icon (a document with three ascending chart bars,
    distinct from the spreadsheet icon the Excel export already owns)
  - Teal-bordered, label `"Generate report"`
  - Hover/press behaves the same as the existing export buttons
  - New theme tokens `theme.colors.report` / `reportDim` added in
    lockstep to both `DARK` and `LIGHT` palettes in `theme.ts` so the
    affordance reads as a distinct color (teal, not the primary
    purple accent and not the format-branded excel-green / csv-blue).
- **Config modal** (`frontend/src/components/ReportConfigModal.tsx`):
  - **Projects scope** — a single "All N projects" / "Select all (N)"
    chip plus a per-project checkbox list. Empty `projects` array is
    the server-side "all projects" sentinel; toggling a single
    project's checkbox drops the array to a concrete name list.
  - **Date range** — `All time` / `Last 7 days` / `Last 30 days` /
    `Custom` chips. Custom reveals two `YYYY-MM-DD` inputs
    (inclusive at the day boundary, validated server-side).
  - **Sections to include** — 7 checkboxes with icons + short hints,
    all on by default. Per-section row counts appear inline once the
    preview is run so the user can see which sections will contribute
    data before they commit.
  - **Output format** — `XLSX` / `CSV` radio chips with the matching
    format icon.
  - **Refresh preview** (secondary footer button) → POSTs the config
    to `/report/preview` and renders the response (session count,
    project count, total API $, total subscription $) in a stat box.
  - **Generate & download** (teal primary footer button) → POSTs the
    same config to `/report/generate`, reads the blob back, parses
    `Content-Disposition` for the filename, and triggers a
    programmatic `<a download>` click. Same fetch+blob pattern as
    the existing export buttons — popup-blocker-safe, real file
    size in the success toast.
- **"Last report" line** below the Projects card
  (`✓ aibastion_report_<UTC>.xlsx · 128.6 KB · 3s ago`) — same
  relative-time / tick-driven render as the existing Excel/CSV
  per-button "last export" lines, just consolidated at the page level
  so the header row's three buttons don't each have their own meta
  line stacked beneath them.

### Backend — the endpoints

- **`POST /report/preview`** (`backend/app.py`): echoes the resolved
  config (including the mtime filter as `from_ts` / `to_ts`) + a
  per-section row count + total API $ + total subscription $. Same
  accounting as `/projects` (delta-within-segment, full-after-reset)
  so the preview's "Total API $" matches what the user sees on the
  Projects card.
- **`POST /report/generate`** (`backend/app.py`): builds the report
  workbook (xlsx) or labeled-section CSV and returns it as a
  downloadable file with the standard
  `Content-Disposition: attachment; filename="aibastion_report_<UTC>.<ext>"`
  contract — same shape as the existing `/export/sessions.*` routes
  (and reusing the same CORS `expose_headers`, so the browser sees
  the real filename). Filename prefix is `aibastion_report_` (not
  `aibastion_sessions_`) so a user with both kinds of file in their
  Downloads can tell them apart at a glance.
- **The 7 sections** (one sheet per section in xlsx, labeled
  `# section_name` block in csv):
  - `session_overview` — project, session name, id, modified, prompt
    count, cost_stale, cost_missing, has-usage-capture
  - `api_costs` — consolidated $ per session + latest raw `/cost`
    value + staleness flag
  - `subscription_costs` — notional $ from `/usage` captures
  - `subscription_usage` — same data source as `subscription_costs`
    but kept as a separate section so the report reader can group
    "quotas" separately from "spend"
  - `cost_history` — every cost capture across every selected
    session, with sidecar filename + capture timestamp + raw total
  - `prompts` — every user prompt per session, full text
  - `context` — latest `/context` capture per session with %
    used + total tokens
- **Date range validation** — unknown `date_range` returns HTTP 400
  with a useful message ("Use 'all', '7d', '30d', or 'custom'.").
  `custom` with malformed `from_date` / `to_date` returns HTTP 400
  naming the parse error. Unknown project name in the `projects` list
  returns HTTP 400 with the available names.
- **Empty-results safety** — if the config selects zero sessions
  (or every section produces 0 rows), xlsx is still a valid workbook
  with a single `empty` sheet explaining "no data matched"; csv is a
  single labeled `# session_overview` block. Without this guard
  openpyxl refuses to save a zero-sheet workbook and the user gets
  HTTP 500.

### MCP — the matching tool

- **`generate_report`** (`backend/app.py`'s `_mcp_generate_report`,
  exposed via the in-process MCP server at `/mcp/mcp`): same config
  shape as the REST endpoints, same writer helpers, written straight
  to disk. `output_path` semantics mirror `export_sessions_xlsx` —
  an existing directory drops a timestamped file into it, an exact
  file path uses it verbatim, omitted = `~/Downloads/`.
  Returns `{path, session_count, total_rows, section_counts}` so the
  calling agent can confirm what was generated without re-reading
  the file. Tool is registered through the standard
  `@mcp_server.tool(name=...)` + `@_mcp_tool_logger(...)` decorator
  pair, matching every other tool in the file.

## New icons (no new npm deps)

The `Icon` component (`frontend/src/components/Icon.tsx`) gained three
new family members, all drawn against the same 24x24 viewBox + round
cap/join style as the existing set:

- `report` — page outline with three ascending vertical bars
  (the "analyzed document" affordance, distinct from the existing
  `spreadsheet` icon)
- `cog` — 8-tooth gear, available for any future "configure"
  affordance (the current modal uses a text "Configure" label, not
  this icon — kept for future use)
- `file` — generic document outline, used as the row bullet inside
  the modal's section checklist

Same base64-data-URI rendering + `getComputedStyle(document.documentElement)`
color-resolution recipe as the existing icons (see
`rn-web-frontend-tweaks` skill for the why and how). Light/dark
mode both re-resolve on theme switch because the color is read at
render time, not baked in at module load.

## Notes

- Version bumped consistently across all canonical locations (`.env`
  not present in this repo, but `frontend/package.json`,
  `frontend/app.json`, the backend `APP_VERSION` default, and the
  README Docker-tag pin).
- New theme token `theme.colors.report` / `reportDim` was added to
  BOTH `DARK` and `LIGHT` palettes in `theme.ts`. The `Palette` type
  is derived from `theme.colors` keys, so adding a new token
  without updating both palettes breaks `tsc --noEmit` — both
  palettes got the new keys.
- The comprehensive report's "consolidated" cost columns reuse
  `_enrich_session` so the figures match what the existing sessions
  list shows (delta-within-segment, full-after-reset). The
  per-capture `cost_history` sheet uses each sidecar's raw `Total
  cost:` line directly so a customer-facing report can stand on
  its own without summing.
- `aibaclaudeprompts-sessions-export` skill was untouched — the
  existing Excel/CSV exports keep their `aibastion_sessions_`
  filename prefix and the same column schema.

## "Generate report" goes PDF-only, with one-click per-session PDF

The PDF report feature itself shipped in 0.14.0 with three
output formats (xlsx / csv / PDF). The xlsx and csv paths were
dropped — the report is now a single `application/pdf` blob drawn
with `reportlab`, and two new one-click entry points were added
so the user can grab a single session's report without going
through the config modal.

### What changed

- **PDF-only output.** The format selector in the Projects-screen
  modal is gone. Both `/report/preview` and `/report/generate`
  now produce a single `application/pdf` blob; the MCP
  `generate_report` tool mirrors the same shape (the `format`
  argument was removed). The xlsx/csv writers and the second
  `format` field in `ReportConfigBody` are removed.
- **Real PDF library.** Backend now uses `reportlab` (5.0+) +
  `Pillow` (transitive dep) to draw tables, paragraphs, and
  section headings on an A4 page. Both are listed in
  `backend/requirements.txt`. The visual style mirrors the app's
  DARK theme tokens (teal section headings, teal-tinted table
  headers, dark panel backgrounds, alternating row tints, page
  numbers + timestamp footer).
- **New `ReportButton` component**
  (`frontend/src/components/ReportButton.tsx`). One-click
  teal-bordered button that POSTs to `/sessions/{id}/report`,
  downloads the resulting PDF via the fetch+blob pattern, fires
  the success toast with filename + size. Used by the two new
  entry points below.

### Three button locations

1. **Main Projects page** (already there from earlier in 0.14.0) —
   the "Generate report .pdf" button in the same header row as
   "Export to Excel" and "Export to CSV". Still opens the full
   config modal (project scope, date range, sections to include).
2. **Sessions list** (new) — a small "PDF" `ReportButton` in
   each session row, right after the existing "Copy" button.
   One click downloads the report for that one session — no
   modal, no config.
3. **Session Detail** (new) — a medium-sized "Generate report"
   `ReportButton` at the top-right of the cover card, right next
   to the cost summary pills (prompts, spend, week %, context).
   Same one-click behavior: scope is fixed to the current
   session.

### Backend — new endpoint

- **`POST /sessions/{session_id}/report`** (`backend/app.py`):
  Single-session PDF generator. Same `ReportButton`-style scope
  (no project picker, no date range) — the use-case is "give me
  a PDF of this one session, right now". Returns the same
  `application/pdf` blob with the standard
  `Content-Disposition: attachment; filename="aibastion_report_<UTC>.pdf"`
  contract. Reuses the same `_build_report_pdf()` and section
  builders as the multi-session `/report/generate`, so a single
  PDF looks identical to one row in the multi-session report.

### Visual design (the PDF)

- **Cover block**: title (e.g. "Claude usage report" for
  multi-project, "Session report · <name>" for single) + subtitle
  ("all sessions · N projects · generated … UTC") + a 4-column
  summary box (Total sessions / Total prompts / Total API $ /
  Total subscription $) styled to match the UI's "Total spend"
  tile.
- **Per-section content**: one section per included key, in the
  same order as the modal. Each gets a teal section heading +
  either a styled table (Session overview, API costs,
  Subscription costs, Subscription usage, Cost history) or a
  per-session card list (Prompts, Context).
- **Tables**: teal-tinted header row, alternating dark/panel-alt
  row backgrounds, thin teal border so the columns feel "owned"
  by the report's primary color. Long text wraps inside the
  column (cells are `Paragraph` objects, not raw strings).
- **Footer**: "aibaclaudeprompts · generated <UTC> · Page N" on
  every page in dim gray.

### Files changed (in addition to the rest of 0.14.0)

- `backend/app.py` — replaced xlsx/csv report machinery with
  `_build_report_pdf()`; added
  `_collect_report_sessions_for_session()`, `SessionReportBody`,
  `POST /sessions/{session_id}/report`; removed
  `_build_report_workbook()`, `_write_report_csv()`, the
  `_export_session_rows` xlsx/csv-specific helpers' references
  in the report block; trimmed `ReportConfigBody.format`
  field.
- `backend/requirements.txt` — added `reportlab>=5.0` and
  `Pillow>=10.0` (transitive dep).
- `frontend/src/components/ReportConfigModal.tsx` — removed
  format selector; renamed "Generate & download" button to
  "Generate PDF"; updated fallback filename to always use
  `.pdf`.
- `frontend/src/components/ReportButton.tsx` — new one-click
  button component.
- `frontend/src/api.ts` — removed `format` from `ReportConfig`
  and `ReportPreview` types; added `reportSessionUrl()` helper.
- `frontend/src/screens/SessionsScreen.tsx` — added
  `<ReportButton sessionId={item.session_id} />` in each row.
- `frontend/src/screens/SessionDetailScreen.tsx` — added
  `<ReportButton size="md" label="Generate report" />` at the
  top-right of the cover card; metaPillsRow now wraps below
  the report button so the cover card's right column doesn't
  blow out.
- `frontend/src/screens/ProjectsScreen.tsx` — added `.pdf`
  subtext to the existing "Generate report" button so the user
  knows the output format at a glance.
- `frontend/App.tsx` — passes `notify` to `SessionsScreen` so
  the row's report button can fire toasts.

## Notes

- All version strings stay at **0.14.0** — this PDF-only
  change is part of the 0.14.0 release, not a new version.
- The `aibaclaudeprompts-sessions-export` skill (covering the
  xlsx/csv exports) was deliberately left untouched — those
  routes still exist and produce the same `aibastion_sessions_`
  files. Only the report feature (which produced
  `aibastion_report_` files) collapsed to PDF.
- `reportlab` requires `Pillow` at import time; if the user
  pulls this image without rebuilding the venv, the import
  fails on first request with `ModuleNotFoundError: No module
  named 'PIL'`. Listed both in `requirements.txt` so a clean
  install gets both.
- The MCP `generate_report` tool's `format` argument was removed
  (the report is always PDF now). Any existing Claude Code
  session calling `generate_report(format="xlsx", ...)` will get
  a 400-ish "unexpected keyword argument" from FastMCP's schema
  check — this is a breaking change for that tool, intentional
  and called out so it's not a silent surprise.

## Pin `mcp<2` — the published 0.14.0 image could not boot

`backend/requirements.txt` declared `mcp>=1.28` with no upper bound.
pip resolves a bare `>=` to the newest release on every *fresh*
install, so the requirement silently crossed into mcp 2.x — the
release that renamed `FastMCP` to `MCPServer` and removed
`mcp.server.fastmcp`. `backend/app.py` imports exactly that module:

```python
from mcp.server.fastmcp import FastMCP
```

so a fresh install — or any Docker build, which always starts from a
clean layer — died at import time:

```
ModuleNotFoundError: No module named 'mcp.server.fastmcp'.
This is mcp 2.x, where FastMCP was renamed to MCPServer ...
```

The published `aibastion/aibaclaudeprompts:0.14.0` and `:latest`
images therefore exited code 1 at boot, before uvicorn ever bound
the port. The repository's own `backend/.venv` kept working because
an existing venv is never re-resolved — which is why the checkout
looked healthy while the published image was dead. `.env`'s stale
`VERSION=0.13.0` hid the problem a second time over: deploying
without syncing it would have re-tagged the *working* 0.13.0 image
with 0.14.0 code.

The fix is the upper bound the requirement was always missing:

```
mcp>=1.28,<2
```

Verified: a throwaway venv now resolves mcp 1.30.0 and imports
`app` cleanly; a locally built image boots, serves `/health` as
`{"ok":true,"version":"0.14.0",…}`, answers the frontend at `/`,
and lists all 11 MCP tools over `/mcp/mcp`.

### Notes

- Version strings stay at **0.14.0** — this is a repair of the
  0.14.0 image, not a new release. `.env`'s `VERSION` and
  `EXPO_PUBLIC_VERSION` were synced from their stale `0.13.0` /
  `0.12.0` values up to `0.14.0` so the Docker Hub tag matches the
  code it ships.
- The general rule this exposes: **every dependency with a known
  breaking major must carry an upper bound**, and the health of a
  dependency set is proven in a throwaway venv — never in the
  project's existing one, which structurally cannot show a broken
  pin.
- The published `:0.14.0` and `:latest` tags were overwritten with
  the fixed build. The previous (boot-broken) manifests remain
  addressable by digest but are superseded by the tag.
