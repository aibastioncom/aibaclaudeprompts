# Changelog — 0.13.0

## Icon-bearing Export to Excel / CSV buttons

The two export buttons in the Projects screen header were text-only
("Export to Excel" / "Export to CSV") in 0.12.0. They're now properly
icon-bearing and format-themed:

- **Inline SVG icons** — a tiny new `Icon` component
  (`frontend/src/components/Icon.tsx`) renders real SVG via base64 data
  URIs, with no new npm deps. The spreadsheet icon (header band + column
  dividers) sits next to "Excel", and a document-with-comma icon next to
  "CSV". Icons are accessible (`accessibilityLabel`), and resolve the
  theme CSS var to a real hex at render time so light/dark mode both
  render correctly.
- **Format-themed borders + hover tints** — Excel = Microsoft green,
  CSV = blue. New `theme.colors.excel` / `excelDim` / `csv` / `csvDim`
  tokens added in lockstep to both `DARK` and `LIGHT` palettes in
  `theme.ts`. The icon color and the border always match, and the hover
  state fills the button with the dim variant of the same hue.
- **File-extension hint** under each label (`.xlsx` / `.csv`) so the
  format is unambiguous at a glance.
- **Per-button last-export metadata line** below each button
  (`✓ aibastion_sessions_<UTC>.xlsx · 9.7 KB · 3s ago`). The relative
  time is driven by a single 15s `setInterval` in `ProjectsScreen` so
  it stays fresh without each button owning its own timer.
- **Download progress state** — clicking swaps the icon for a colored
  spinner and dims the whole button to 65% opacity; double-clicks are
  ignored while in flight.
- **Success / error toast** wired through the existing `App.tsx`
  `notify` helper. Success: `Excel downloaded:
  aibastion_sessions_<UTC>.xlsx (9.7 KB)`. Error: red border on the
  button, error toast, prior successful export's metadata preserved so
  the user still sees their last good filename.

The download mechanism is still `fetch(url).then(r => r.blob())` →
programmatic `<a download>` click (popup-blocker-safe) — that was 0.12.0
and stays.

## Fix: downloaded file was saving as `xlsx_sessions.xlsx`

A user-visible regression in 0.12.0: clicking "Export to Excel" in the
browser produced a file named `xlsx_sessions.xlsx` (or `csv_sessions.csv`)
instead of the server's `aibastion_sessions_<UTC>.xlsx`.

- **Root cause:** the backend's `CORSMiddleware` was only allowing the
  default CORS-safelisted response headers. `Content-Disposition` is not
  safelisted, so the browser's `fetch()` returned `null` for it. The
  frontend's filename-parsing regex then fell through to a placeholder
  (`${format}_sessions`) and saved the file under that name.
- **Why `curl` never showed the bug:** CORS is browser-only; the CLI
  client always saw the raw `Content-Disposition` and saved the right
  name. That's what hid the regression in 0.12.0's manual smoke tests.
- **Fix:** added
  `expose_headers=["Content-Disposition", "Content-Length"]` to the
  `CORSMiddleware` in `backend/app.py` so the browser can actually read
  the filename the server sent. `Content-Length` lets the UI show a
  real progress bar / file size without buffering the whole body.
- **Defense in depth:** the frontend's filename-fallback was upgraded
  from `${format}_sessions` to a local UTC timestamp builder that
  produces the same `aibastion_sessions_<UTC>.<ext>` shape the backend
  uses. If some future proxy ever strips the CORS header again, the
  user still gets a well-formed filename (1s skew is the worst case)
  rather than `xlsx_sessions.xlsx` style cruft.

## Notes

- Version bumped consistently across all canonical locations (`.env`,
  `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin).
- The `Icon` component and the `theme.colors.excel/csv` tokens are
  reusable outside the export buttons — if a future screen needs a
  similar format-specific affordance, reach for them rather than
  hand-rolling another set of inline SVGs.
