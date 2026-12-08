# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository hosting

The main repo is **GitHub**: `git@github.com:aibastioncom/aibaclaudeprompts.git`
(remote `origin`). The old GitLab repo (`gitlab.com/aibastion/aibaclaudeprompts`,
remote `gitlab`) is a read-only **archive** — don't push new work there.
Public URLs in `README.md`, `MCP.md` and `aibastion-plugin/.claude-plugin/plugin.json`
point at GitHub; old changelogs under `docs/` keep their historical GitLab URLs.
Docker Hub stays at `aibastion/aibaclaudeprompts` (a different namespace from
the GitHub org `aibastioncom`).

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

**Sessions sharing a name share one sidecar set — count it once.**
Sidecars are keyed by sanitized session *name*, not id, so when Claude
Code continues a session under a new id (parent gets a
`{"type":"continued-in","continuedInSessionId":…}` record; the child
copies history and keeps the custom title) or leaves a title-only stub
`.jsonl`, every same-named session reads the *same* cost/usage files.
`_cost_groups` picks one owner per name group (has messages, newest
mtime); `_project_cost_rollup` sums owners only, and
`_annotate_session_links` (sessions list, export, report) blanks
`cost`/`usage` on the rest and sets `cost_counted_in`, plus
`continued_in`/`continued_from`/`is_stub` for the UI badges. Any new
cost aggregation over a project's sessions must go through one of these.

**Stale-cost detection compares prompt counts, not file mtimes.** A
session is flagged `cost_stale` when more than **1** user prompt
(`type:"user"` in the .jsonl, content not starting with `<`, ISO
`timestamp` field) was added after the latest cost sidecar was saved.
One trailing prompt (the user's "bye"/exit line) is intentionally
allowed; two or more means real work happened after the `/cost`
capture so the saved total is out of date. The count comes from
`_count_user_prompts_after(jsonl, after_ts)` in `backend/app.py` —
reuse it instead of writing a new walker. The threshold `> 1` is a
hardcoded magic number with a comment at the use site. "Latest
cost sidecar" means the newer of the latest `_cost_` and `_usage_`
sidecar (`_compute_cost_staleness`), so a subscription-only session
with a fresh `/usage` capture isn't flagged `cost_missing` — the
check is mode-agnostic, matching the merged cost box in the UI.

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

**The MCP server is mounted in-process onto the same FastAPI app** —
not a separate service/container/port. `mcp_server = FastMCP(...)` is
created near the top of `backend/app.py`, before `app = FastAPI(...)`,
because the app's `lifespan` has to start `mcp_server.session_manager.run()`
itself — Starlette doesn't auto-run a mounted sub-app's own lifespan. Every
tool function is named `_mcp_<name>` (e.g. `_mcp_check_saved_cost`) to
avoid colliding with the existing route functions of the same/similar
name (`list_projects`, `list_sessions`, `get_context`, `get_usage`,
`save_cost`) that these tools call directly as plain Python functions —
FastAPI's route decorators return the undecorated function, so this works
with zero duplicated logic and no HTTP hop. The *exposed* MCP tool name is
set via `name=` on the decorator, independent of the Python function name.

**MCP tool naming: "cost" is $ spend, "usage" is subscription quota — kept
strictly separate.** `check_saved_cost`, `check_checkpoint_cost`,
`check_total_cost`, and `save_cost` are $ tools; `check_subscription_usage`
is the actual "usage" concept
(session/week quota %, from `/usage` pastes — see `get_usage` above).
Earlier this was one tool literally named `check_usage` that returned $
cost, colliding with this repo's *other*, unrelated "usage" concept — that
naming collision was part of what made its output confusing (on top of it
conflating two different cost sources, see next entry). Don't reintroduce
"usage" into a $-cost tool name. Every tool in `backend/app.py`'s MCP
section is wrapped with the shared `_mcp_tool_logger` decorator (entry +
completion + exception `log.info`/`log.exception` calls) — add new tools
through that decorator rather than hand-rolling logging per tool.

**The MCP endpoint is `/mcp/mcp`, not `/mcp`.** `app.mount("/mcp",
mcp_server.streamable_http_app())` combined with the SDK's own default
internal route (also `/mcp`) doubles up. This is deliberate, not an
oversight: Starlette compiles `Mount("/mcp")` as `/mcp/{path:path}`, which
requires a literal `/` after the prefix — a bare `/mcp` request
307-redirects to `/mcp/` before it can match anything. `httpx` (what the
`mcp` SDK's client uses) doesn't follow redirects by default, so relying
on that redirect would silently break real MCP clients. Mounting the
sub-app at `/` instead (to get a bare `/mcp`) isn't safe either — the
frontend static files are *also* mounted at `/` further down as a
Docker/production catch-all, and Starlette dispatches to the first
full-match route it finds, so an MCP mount at `/` would swallow every
frontend request before StaticFiles ever saw it. `/mcp/mcp` matches
directly with no redirect involved, at the cost of a slightly odd-looking
URL — see `README.md`'s `claude mcp add` snippet for the exact address to
give clients.

**MCP "current session" is resolved by recency, not by decoding cwd —
but recency alone isn't trusted when it's ambiguous.** Claude Code
encodes a project's absolute path into its `~/.claude/projects/`
directory name, but nothing in this repo documents or reverses that
encoding (`project_display_name` just returns the raw dirname). Rather
than guess at it, `_resolve_target_session` in `backend/app.py` defaults
an omitted `session_id` to the most recently modified `.jsonl`
(optionally narrowed to one `project` dirname) — the session actually
being appended to right now is, in practice, "the current one," without
needing the caller's cwd at all. This silently picked the *wrong* session
once: two Claude Code sessions were open concurrently in the same project
directory, both actively appended to within about a second of each other,
and `save_cost` (the one mutating tool here) wrote a sidecar permanently
attributed to the wrong session's id/name. `_resolve_target_session` now
refuses to guess when the top two candidates' mtimes are within
`_AMBIGUOUS_SESSION_WINDOW_SECONDS` (default 30s, overridable via
`AIBACLAUDEPROMPTS_AMBIGUOUS_SESSION_WINDOW_SECONDS`) of each other,
raising `HTTPException(400)` naming both candidates and asking the caller
for an explicit `session_id`/`project` instead. The guard lives in
`_resolve_target_session` itself, not just in `save_cost`, so it protects
every tool that resolves "current" by omission — a misattributed *read*
can itself feed a later wrong decision, not only a misattributed write.
It only changes behavior when there's genuine concurrent activity; the
common single-active-session case (and "check my current cost" with no
IDs) is unaffected. The cost tools' docstrings additionally nudge the
calling LLM to reuse a `session_id` it already resolved earlier in the
same conversation rather than re-resolving by omission every call — the
guard is a backstop for when that behavioral nudge isn't followed, or
can't be (e.g. a session's very first call in a conversation, with no
prior `session_id` to reuse).

**`check_checkpoint_cost`'s `recorded_checkpoint` cross-references by
`lastSessionId`, not by path.** Claude Code itself checkpoints `lastCost`
per project into
`~/.claude.json` on session end/backgrounding (confirmed by diffing
`~/.claude/backups/.claude.json.backup.*` snapshots across a live
session — it does **not** update continuously while a session is still
running, so it commonly lags the true live total). Mapping a resolved
session id back to *which* project entry in `~/.claude.json` covers it
would require the same undocumented dirname encoding as above; matching
on each project entry's `lastSessionId` field instead sidesteps that
entirely and degrades gracefully (`None`) both when no checkpoint has
landed yet for that exact session and when `~/.claude.json` isn't mounted
into the container at all (it's a separate, optional bind mount from
`~/.claude/projects` — see `README.md`).

**`check_checkpoint_cost` also reads a `live_cost` from the statusline
hook, resolved via `_statusline_live_cost_for_session`.** Claude Code's
true live in-process cost counter is otherwise unrecoverable from disk (it
only pushes to the statusline hook script transiently, and only
checkpoints to `~/.claude.json` at session end/backgrounding — see the
`recorded_checkpoint` entry above). `scripts/statusline-command.sh`
(macOS/Linux) and `scripts/statusline-command.ps1` (Windows) — shipped in
this repo and installed by the user into `~/.claude/statusline-command.sh`
/ `.ps1`, documented end-to-end in `MCP.md` and field-by-field in
`STATUSLINE_NOTES.md` — write `~/.claude/statusline-cost/
<session_id>.json` as a side effect every time Claude Code re-renders the
status line (i.e. after every assistant message) — the only place that
live number ever lands on disk. `live_cost`/`live_cost_updated_at` read
that file back and are the freshest of `check_checkpoint_cost`'s two
fields; prefer them over `recorded_checkpoint` when both are present. Both
degrade gracefully to `None` (no statusline script installed yet, or a
session the statusline hasn't rendered for yet).

**`/cost` is an alias of `/usage` in current Claude Code (2.1.3xx) —
the API/Subscription split is about billing, not commands.** It's one
screen: API users get the session cost block, subscribers get the same
block plus plan-quota bars ("Current session"/"Current week"). The cost
line is labelled `Total cost:` in older builds and `Estimated cost:` in
current docs; `cost_mod.COST_LINE_RE` and the combined script's
`RAW_COST_RE` accept both, as does the frontend `classifyPaste`, which
routes a paste by the presence of the quota block. The tracking mode
(`~/.claude/aibaclaudeprompts.json`) only picks which sidecar kind a
paste is saved as; `check_saved_cost` reports `consolidated_cost` (cost
sidecars), `subscription_cost` (usage sidecars) and `combined_cost`.
Subscription quota also arrives automatically: the statusline scripts
copy Claude Code's `rate_limits` (subscribers only, after the first API
response) into the same `statusline-cost/<id>.json`, read back by
`_statusline_live_quota_for_session` as `live_quota` on
`GET /sessions/{id}/usage` and `check_subscription_usage`. Saving a
subscription capture from Claude Code is `save_subscription_usage`
(`/aibastion:subscription_save`) — `save_cost` only ever writes
cost sidecars. With no paste it synthesizes the capture from that live
statusline data (`_usage_text_from_live_statusline`);
`_mcp_detect_duplicate_total(..., kind="usage")` guards it like
`save_cost`. It's a "usage"-named tool because it writes the usage
sidecar, consistent with the cost/usage naming split above.

**`check_total_cost` sums `check_saved_cost`'s per-session accounting
across a whole project — the "total cost" tool, as opposed to
`check_saved_cost`/`check_checkpoint_cost`/`live_cost`'s single-session
"current cost."** It resolves a project (explicit `project`, else
`session_id`'s project, else the most-recently-modified session's project
— same "current" semantics as every other cost tool) and calls
`_project_cost_rollup` (the same per-project segment-summed loop
`list_projects` uses) for just that one project, so it doesn't need every
project listed and filtered client-side.

**`save_cost` refuses to save a total identical to the last capture.**
`_mcp_detect_duplicate_total` in `backend/app.py` blocks (`HTTPException`
400) a save whose parsed total exactly matches the latest existing
sidecar's total, unless `segment_reset` (explicit or auto-detected via
`_mcp_detect_process_restart`) or `allow_duplicate_total=True` is set.
This exists because an agent once "saved current cost" by carrying
forward a stale saved total when neither `check_saved_cost` (stale) nor
`check_checkpoint_cost` (`null`) had a trustworthy figure — producing
confidently-wrong data instead of admitting there was nothing reliable to
report. Real cumulative spend essentially never lands on the identical
cent twice, so an exact match is a strong, cheap signal of exactly that
mistake. The fix is mostly behavioral (the docstrings on all three cost
tools now say explicitly: never fabricate a figure from a stale capture,
ask the user for a fresh `/cost` paste or their observed value instead)
— this guard is the mechanical backstop for when that's not enough.

**`aibastion-plugin/` exists because plain `~/.claude/commands/*.md`
files are never namespaced.** The command name for a loose file is just
its filename (`check_saved_cost.md` → `/check_saved_cost`, no matter
what directory it's in) — there is no way to force a colon prefix that
way. A guaranteed `aibastion:` prefix on every command requires shipping
a real Claude Code **plugin**, since a plugin's own `name` field (here
`"aibastion"` in `aibastion-plugin/.claude-plugin/plugin.json`) *is* the
namespace for its `commands/*.md` files. The plugin is a subdirectory,
not the repo root, specifically so installing it (which copies the
plugin directory into Claude Code's plugin cache) doesn't drag the
entire app — `backend/`, `frontend/`, etc. — along with it.
`aibastion-plugin/.mcp.json` bundles the same MCP server registration
`README.md`/`MCP.md` also document adding by hand
(`claude mcp add ... aibaclaudeprompts http://localhost:8765/mcp/mcp`),
so installing the plugin is a superset of the manual step, not an
alternative to it — see MCP.md's "Custom commands" section for the
migration note about ending up with the server registered twice. The
repo-root `.claude-plugin/marketplace.json` is what lets the plugin be
installed via `claude plugin marketplace add <this-repo-url>` +
`claude plugin install aibastion@aibaclaudeprompts` for users who don't
have this repo cloned (e.g. Docker-only users); its `source` field points
at `./aibastion-plugin`, not `./`, for the same "don't cache-copy the
whole app" reason. Each command file's `allowed-tools` frontmatter uses
the scoped MCP tool name format `mcp__plugin_aibastion_aibaclaudeprompts__<tool>`
(plugin name + the `.mcp.json` server key `aibaclaudeprompts`, per
Claude Code's plugin-MCP-tool-naming convention) to pre-approve exactly
the tools it calls without widening `allowed-tools` to every tool.

**Cost slash commands are named billing-mode × action, not 1:1 by tool.**
Users found six overlapping cost/usage command names confusing, so the
plugin exposes a 2×2 grid instead — `api_save` (→ `save_cost`),
`api_read` (→ `check_checkpoint_cost` + `check_saved_cost`),
`subscription_save` (→ `save_subscription_usage`), `subscription_read`
(→ `check_subscription_usage` + `check_saved_cost`) — mirrored by the
"Track your costs" table in `README.md`. The MCP *tool* names are
unchanged (plain-language MCP use still sees them). Keep the README
table, MCP.md's command tables and the command files in sync; don't add
new cost commands outside that grid without a reason.

## Supported platforms

Linux, macOS, and Windows — both natively (Python 3.12 + Node 20) and
via the multi-arch Docker image (`linux/amd64`, `linux/arm64`). All
filesystem access goes through `pathlib.Path` and `Path.home()`, so
`~/.claude/projects` resolves correctly on each OS. Sidecar timestamps
(filename and `Saved at:` header) are written in UTC so they're
unambiguous when a session is saved on one OS/TZ and read on another
(e.g. host writes, container reads).

**The MCP server's cross-platform story is the two `scripts/
statusline-command.{sh,ps1}` files, not the backend.** The backend itself
needs no OS-specific code for MCP (it just reads whatever
`~/.claude/statusline-cost/<session_id>.json` and `~/.claude.json` happen
to contain). The one genuinely OS-specific piece is *producing*
`live_cost`: Claude Code's `statusLine.command` is a plain shell command,
so getting the live-cost side effect (see the `check_checkpoint_cost`
entry above) onto disk requires a script in whatever shell that OS's
users actually have — bash+jq+awk on macOS/Linux, PowerShell 7 on
Windows. Both scripts are kept behaviorally identical (same stdout
format, same JSON side effect) — if you change one, change the other the
same way, and update both code fences under `STATUSLINE_NOTES.md`'s
"Script body" section point at the files rather than embedding a copy, so
there's exactly one place the actual script content lives.

**MCP is documented as local-run-only (README's "run locally", not
Docker), by product decision, not hard technical necessity.** Every tool
needs `~/.claude/projects` (always bind-mounted in the Docker examples
too), and most would work fine against the Dockerized backend as-is —
only `live_cost` is actually blocked in Docker, because
`~/.claude/statusline-cost/` isn't part of the documented bind mounts
there (and mixing a host-written, container-read mount for a directory a
host-side script writes to concurrently isn't tested). Don't state in
docs that Docker MCP is technically broken across the board — it isn't;
it's just not the documented/supported path yet.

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
