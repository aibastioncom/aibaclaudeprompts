# Changelog — 0.7.0

## All-projects cost summary on the main page

The projects list (the screen the app lands on) now shows a compact
summary bar at the top of the card so the user can see the global cost
rollup without having to add anything up in their head. It mirrors the
cost model the rest of the app already uses (no new endpoint, no new
filesystem walk) and reacts live to the project filter.

### What changed

- **New summary bar in `ProjectsScreen.tsx`** with three tiles: **Total
  cost** (sum of every project's `cost`, in accent color when > 0 and
  `—` dimmed when no project has any cost captured yet), **Sessions**
  (total session count across visible projects), and **Projects**
  (count of visible projects; the label switches to *Matching projects*
  when a filter is active so the number is always honest about what
  it's counting).
- **Computed client-side from the existing `/projects` payload.** The
  backend already iterates every project for the list endpoint and
  returns each project's segment-summed cost (delta within a continuous
  run, full raw after a reset — see `_enrich_with_cumulative`), so the
  global aggregate is the simple sum of each row's `cost`. No new
  endpoint, no second traversal of `~/.claude/projects`, no recompute
  on the client of anything that isn't already a row on screen.
- **Live-recalculates with the filter** via a `useMemo` keyed on the
  filtered list, so typing in the search box immediately re-rolls the
  bar and the totals always reflect what the user is currently looking
  at.
- **Null-safe.** If no project has any cost captured, the Total cost
  tile shows `—` dimmed; the Sessions and Projects tiles still show
  real counts, so a brand-new install doesn't render a confusing "0
  across 0 projects" row.

### Notes

- The bar is purely additive — every existing project row, the per-row
  cost chip, the filter input, and the project/session navigation all
  behave exactly as before.
- Version bumped consistently across all canonical locations
  (`.env`, `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin). `.env.example`
  was intentionally left at its existing `0.1.0` placeholder — it is a
  template, not a live version pin, and prior releases (0.4.0, 0.6.0)
  treated it the same way.
