# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Architecture (the non-obvious bits)

**Business logic lives in `utils/`, not the backend.** The four scripts
(`claude_find_sesion_id.py`, `claude_save_prompt_costs.py`,
`claude_save_prompt_context.py`, `claude_session_propmts_and_cost_and_context.py`)
in the `utils/` directory do the real work — parsing prompts, costs,
context. `backend/app.py` adds `utils/` to `sys.path` and imports the
modules; no copy-pasted logic and no fork.

These four scripts originally lived in a sibling `aibautils/` repo (and
still do — `video_script_writer.py` lives there). This project copied them
in so it can stand alone without the sibling-dir convention.

**Sidecar file convention.** Every "saved" artifact is a `.txt` next to
the session's `.jsonl` in `~/.claude/projects/<project>/`:

| Kind     | Filename                                       | Written by                              |
|----------|------------------------------------------------|-----------------------------------------|
| prompts  | `<sanitized_name>_<YYYYMMDD_HHMMSS>.txt`       | `finder.save_prompts_to_file`           |
| cost     | `<sanitized_name>_cost_<YYYYMMDD_HHMMSS>.txt`  | `cost_mod.save_cost_to_file`            |
| context  | `<sanitized_name>_context_<YYYYMMDD_HHMMSS>.txt` | `ctx_mod.save_context_to_file`        |

Files saved by the UI are interchangeable with files saved by the original
TUI scripts. When listing or computing the "latest" of a kind, both sides
use `combined_mod._find_latest_sidecar` — newest timestamp wins.

**Cost is never computed from token counts.** It comes from the user's
pasted `/cost` output (`Total cost: $X.XX`). The .jsonl-based estimate
that used to exist was unreliable and was removed upstream.

**Cost rollups happen in the backend, not the frontend.** `/projects`
returns each project's `cost` (sum of every session's consolidated
cost) and `session_count`. `/projects/{name}/sessions` returns per
session: `cost` (consolidated total), `mtime` (jsonl mtime),
`cost_stale`, and `prompts_after_cost`. The UI just renders these —
don't recompute sums on the client.

**Cost consolidation is delta-within-segment, full-after-reset.**
`/cost` reports the *cumulative* total for a continuous session, so a
session's consolidated cost is **not** a plain sum of its captures. In
`_enrich_with_cumulative` (the single source of truth — every rollup
flows through it) each capture contributes only its *increase* over the
previous capture (`raw - prev_raw`) while the session is continuous;
the first capture, and any capture whose raw total *dropped* vs the
previous (a reset → `segment_reset: True`), contributes its full raw
value as a fresh segment. The result equals the sum of each continuous
segment's final value. Captures are fed in chronological order
(`list_saved_cost_files` sorts by `..._cost_YYYYMMDD_HHMMSS.txt`
filename), which the delta rule relies on.

**Hidden resets: the `Segment: reset` marker.** A reset is only
auto-detectable when `/cost` *drops*. When the session is resumed (a
fresh Claude process) the counter restarts at ~0 but the next capture
can still read *higher* than the last — a reset hidden behind an
ascending cost, invisible to the drop heuristic. So a capture can be
manually marked a fresh segment: `cost_mod.save_cost_to_file(...,
segment_reset=True)` writes a `Segment: reset` header line,
`combined_mod.parse_segment_reset_from_cost_file` reads it back, and
`_enrich_with_cumulative` treats a `forced_reset` capture as full-raw
(it carries both `segment_reset` = cost-dropped and `forced_reset` =
user-marked; either forces full-raw). The UI exposes this as a
checkbox next to "Save /cost"; ticking it is entirely the user's
call — there is intentionally no auto-detection of a resume. (An
earlier `resumed_since_latest` hint scanned the .jsonl for the
synthetic `model == "<synthetic>"` line, but Claude Code injects that
line routinely *within* a continuous session — after file-history
snapshots and permission-mode/local-command events — so it had no
reliable correlation to a fresh process and was removed. Claude Code
writes no explicit resume marker.)

**Stale-cost detection compares prompt counts, not file mtimes.** A
session is flagged `cost_stale` when more than **1** user prompt
(`type:"user"` in the .jsonl, content not starting with `<`, ISO
`timestamp` field) was added after the latest cost sidecar was saved.
One trailing prompt (the user's "bye"/exit line) is intentionally
allowed; two or more means real work happened after the `/cost`
capture so the saved total is out of date. The count comes from
`_count_user_prompts_after(jsonl, after_ts)` in `backend/app.py` —
reuse it instead of writing a new walker. The threshold `> 1` is a
hardcoded magic number with a comment at the use site.

**The cost sidecar's save-time prefers content, but only when the ISO
is TZ-aware.** `_cost_saved_at(cost_file)` parses the `Saved at: <ISO>`
header line written by `cost_mod.save_cost_to_file`, but only trusts
it when the timestamp has an explicit offset (`Z` or `±HH:MM`).
Naive timestamps fall back to `st_mtime`. The reason: Python's
`datetime.fromisoformat(...).timestamp()` interprets a naive ISO in
the *current process's* local TZ, which silently skews by hours when
the host (e.g. Europe/Warsaw) saved the file and a UTC Docker
container parses it — that broke the stale-cost flag in Docker until
the fallback was added. New saves are written with explicit UTC
(`datetime.now(timezone.utc).isoformat(...)`) so the content path is
unambiguous going forward; old naive files keep working via mtime on
Linux bind mounts (which preserve host mtimes). `_cost_file_meta(p)`
wraps `_file_meta(p)` to put this resolved value into the `mtime`
field of every cost-side `FileMeta` returned to the UI so display
matches the logic; prompts and context sidecars keep using
filesystem `st_mtime`.

**Per-file parsed totals on the cost endpoint.** `/sessions/{sid}/cost`
enriches each entry in `saved_files` with its own parsed `total`
(via `combined_mod.parse_total_from_cost_file`). The frontend uses
this to draw the "Cost history" card with chronological totals + deltas.
Don't strip this field — the UI relies on it.

**Sessions are sorted client-side, newest first.** `SessionsScreen`
sorts by `mtime` descending after filtering. The backend returns
them in `finder.get_sessions` filesystem order (alphabetical by
filename).

**No scenario / video-script feature here.** This project intentionally
omits the YouTube content-package generator that lives in the sibling
`aibapub` project (which imports `video_script_writer.py` from
`aibautils/`). If you want that, use `aibapub` — don't bolt it onto this
backend.

**Frontend "router" is a tagged union in `App.tsx`.** No react-navigation
dependency. `ViewState` is `{name:'projects'} | {name:'sessions',project} |
{name:'detail',project,session}`. Adding a screen = adding a variant and a
branch in the render block.

**`/files/read` is sandboxed.** Resolves the requested path and rejects
anything outside `~/.claude/projects/` with 400. Don't widen this.

## Supported platforms

Linux, macOS, and Windows — both natively (Python 3.12 + Node 20) and
via the multi-arch Docker image (`linux/amd64`, `linux/arm64`). All
filesystem access goes through `pathlib.Path` and `Path.home()`, so
`~/.claude/projects` resolves correctly on each OS. Sidecar timestamps
(filename and `Saved at:` header) are written in UTC so they're
unambiguous when a session is saved on one OS/TZ and read on another
(e.g. host writes, container reads).

## Run / build / typecheck

```sh
# backend (port 8765) — venv is at backend/.venv
cd backend && .venv/bin/uvicorn app:app --port 8765 --reload

# frontend dev server (port 8081)
cd frontend && npm run web

# frontend typecheck — no jest/test runner is configured
cd frontend && npx tsc --noEmit

# frontend production web bundle (catches Metro bundling errors tsc misses)
cd frontend && npx expo export --platform web --output-dir dist
```

CORS on the backend is `allow_origins=["*"]` for dev convenience — keep
that in mind before exposing it on a non-localhost interface.

To point the frontend at a non-default backend, set
`EXPO_PUBLIC_API_BASE` (read once in `src/api.ts`).

## Editing notes

- **Adding an endpoint:** add the route in `backend/app.py`, then add a
  matching method to `frontend/src/api.ts` and a UI affordance somewhere
  under `frontend/src/screens/`.
- **Don't reimplement what `utils/` already does** — import it. If
  you find yourself parsing a `Total cost:` line in this repo, check
  whether `cost_mod.parse_total_cost` already does it. Likewise
  reuse `combined_mod.parse_total_from_cost_file`,
  `combined_mod.parse_usage_from_context_file`, and
  `combined_mod._find_latest_sidecar` for sidecar work.
- **Hover/press styling on `Pressable`** uses RN-Web-only `state.hovered`,
  which TS doesn't know about — the existing pattern is
  `style={(state: any) => [...]}`. Keep it that way unless you're
  pulling in `@types/react-native-web`.
