# Changelog — 0.6.0

## Per-project stats screen

A new analytics view aggregates what actually happened across a project's
sessions — agent/subagent usage plus broad activity — computed on demand
from the raw `.jsonl` transcripts.

### What changed

- **New `utils/claude_project_stats.py`** (`compute_project_stats`). It
  walks every `<session_id>.jsonl` in a project directory and aggregates:
  message counts (user/assistant), turns and durations (from
  `type:"system", subtype:"turn_duration"` markers), agent invocations
  broken down by type, Task-subsystem operations (`TaskCreate`/`TaskUpdate`/
  `TaskList`/`TaskGet`/`TaskStop`, surfaced separately from the general
  tool breakdown), overall tool usage, token totals (input / output /
  cache-read / cache-creation), a model breakdown, and the first/last
  activity timestamps. It is read-only and reuses `claude_find_sesion_id`
  for transcript walking — nothing here writes sidecars or touches cost
  (cost stays the responsibility of the `/cost` sidecars and
  `claude_save_prompt_costs`).
- **New backend endpoint `GET /projects/{name}/stats`** (`project_stats`
  in `backend/app.py`) that returns `compute_project_stats`. It is scanned
  only when hit, so the `/projects` list stays fast.
- **New `ProjectStatsScreen`** plus a reusable `Stat` / `StatRow`
  component (`frontend/src/components/Stat.tsx`), and a matching
  `api.projectStats(...)` method with `ProjectStats` / `NameCount` types
  in `frontend/src/api.ts`.
- **Router gains a `stats` variant** in `App.tsx`'s `ViewState` tagged
  union (back-nav resolves to the project's sessions; breadcrumb shows
  "Stats"). `ProjectsScreen` exposes an `onStats` affordance to reach it.

## Mojibake repair on pasted `/cost` and `/context`

Pasting Claude Code's `/context` (or `/cost`) output sometimes arrived
double-encoded (e.g. `MCP tools Â· /mcp` instead of `MCP tools · /mcp`)
because the terminal/clipboard emits UTF-8 that was decoded as
Latin-1/cp1252 and re-encoded as UTF-8. The corruption originates upstream
of the app, so the app now defensively repairs it on the way in.

### What changed

- **Frontend repairs on paste** — new `frontend/src/textRepair.ts`
  (`repairMojibake`) wired into both paste fields in
  `SessionDetailScreen.tsx`, so the input field self-heals and shows clean
  text immediately. It is guarded: a no-op on already-clean text and on
  strings that contain genuine multibyte characters, so it never corrupts
  valid input.
- **Backend safety net** — `_repair_mojibake` in `backend/app.py` runs
  `ftfy.fix_text` on the pasted text in `save_cost` and `save_context`
  before parsing/saving, covering any caller that bypasses the frontend.
  `ftfy>=6.2` added to `backend/requirements.txt`.

### Notes

- This is a defensive repair; the durable fix for the garbling lives on the
  copy source (terminal emulator / clipboard), which is outside app scope.
- Version bumped consistently across all canonical locations
  (`.env`, `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin).
