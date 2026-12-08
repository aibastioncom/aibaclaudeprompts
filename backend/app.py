"""FastAPI backend for the aibaclaudeprompts UI.

Wraps the four CLI/TUI scripts in the in-project ``utils/`` directory so the
React Native Web frontend can:
  - browse Claude projects + sessions
  - save / list prompt sidecar files
  - save / list /cost and /context sidecar files
  - read the combined view (prompts + latest cost + latest context)
"""

from __future__ import annotations

import contextlib
import csv
import functools
import json
import logging
import os
import re
import sys
from pathlib import Path
from typing import Optional

logging.basicConfig(
    level=os.environ.get("AIBACLAUDEPROMPTS_LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger("aibaclaudeprompts")

# Make the in-project utils/ directory importable so we can reuse the
# four claude_*.py scripts without copy-pasting their logic.
# Layout:  aibaclaudeprompts/backend/app.py  →  aibaclaudeprompts/utils/
UTILS_DIR = Path(__file__).resolve().parent.parent / "utils"
if not (UTILS_DIR / "claude_find_sesion_id.py").exists():
    raise RuntimeError(f"claude_*.py scripts not found at {UTILS_DIR}.")
if str(UTILS_DIR) not in sys.path:
    sys.path.insert(0, str(UTILS_DIR))

import ftfy
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from mcp.server.fastmcp import FastMCP
from openpyxl import Workbook
from openpyxl.utils import get_column_letter
from pydantic import BaseModel
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

import claude_find_sesion_id as finder
import claude_project_stats as stats_mod
import claude_save_prompt_context as ctx_mod
import claude_save_prompt_costs as cost_mod
import claude_save_prompt_status as status_mod
import claude_save_prompt_usage as usage_mod
import claude_session_propmts_and_cost_and_context as combined_mod


def _repair_mojibake(text: str) -> str:
    """Undo double-encoding mojibake (e.g. ``Â·`` -> ``·``) in pasted text.

    The corruption originates upstream of this app — the terminal/clipboard
    emits UTF-8 that was decoded as Latin-1/cp1252 and re-encoded as UTF-8.
    The frontend repairs this on paste too; this is the server-side safety
    net (and covers any caller that bypasses the frontend). ``ftfy.fix_text``
    is a no-op on already-clean text, so it's safe to always apply.
    """
    return ftfy.fix_text(text)


APP_VERSION = os.environ.get("VERSION", "0.14.0")

# App-level config (single global setting today: which usage-tracking mode
# the UI foregrounds). Persisted next to the Claude data dir so it survives
# restarts and is shared by every client. See GET/PUT /settings.
SETTINGS_PATH = Path.home() / ".claude" / "aibaclaudeprompts.json"
TRACKING_MODES = ("api", "subscription")
DEFAULT_SETTINGS = {"tracking_mode": "api"}


def _load_settings() -> dict:
    import json as _json

    settings = dict(DEFAULT_SETTINGS)
    try:
        raw = _json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and raw.get("tracking_mode") in TRACKING_MODES:
            settings["tracking_mode"] = raw["tracking_mode"]
    except (OSError, ValueError):
        pass
    return settings


def _save_settings(settings: dict) -> None:
    import json as _json

    SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS_PATH.write_text(_json.dumps(settings, indent=2), encoding="utf-8")


# MCP server (local usage tools): created here, ahead of the FastAPI app,
# because the app's lifespan must start the MCP session manager's task
# group -- Starlette doesn't auto-run a mounted sub-app's own lifespan, so
# it has to be wired into the parent app's lifespan explicitly. Tool
# definitions and the actual app.mount() call are further down, after the
# route functions they call (get_cost, save_cost, PasteBody) are defined.
#
# Final effective path is /mcp/mcp (mounted at "/mcp", the SDK's own
# streamable_http_app() route is *also* "/mcp" by default) -- deliberately
# NOT collapsed to a bare "/mcp": Mount("/mcp") requires a literal "/" after
# the prefix to match at all (Starlette compiles it as "/mcp/{path:path}"),
# so a bare "/mcp" request 307-redirects to "/mcp/" first. httpx (which the
# `mcp` SDK's client uses) does not follow redirects by default, so relying
# on that redirect would silently break real MCP clients. "/mcp/mcp" matches
# directly with no redirect involved. Also can't mount at "/" instead (which
# would sidestep this) -- the frontend static files further down are also
# mounted at "/" as a catch-all in Docker, and Starlette stops at the first
# full-match route, so an MCP mount at "/" would swallow every frontend
# request before it ever reached StaticFiles.
mcp_server = FastMCP("aibaclaudeprompts")


@contextlib.asynccontextmanager
async def _lifespan(_app: FastAPI):
    async with contextlib.AsyncExitStack() as stack:
        await stack.enter_async_context(mcp_server.session_manager.run())
        yield


app = FastAPI(title="aibaclaudeprompts backend", version=APP_VERSION, lifespan=_lifespan)

# Expo web dev server runs on :8081 by default; allow anything in dev.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    # Content-Disposition carries the export filename; without exposing it
    # the browser fetch() hands back `null` and the frontend falls back to
    # a generic name. Content-Length lets the UI show a real progress
    # bar / file size without buffering the whole body.
    expose_headers=["Content-Disposition", "Content-Length"],
)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _project_by_name(name: str) -> Path:
    for p in finder.get_projects():
        if p.name == name:
            return p
    raise HTTPException(status_code=404, detail=f"Project not found: {name}")


def _session_by_id(session_id: str) -> dict:
    f = combined_mod.find_session_file(session_id)
    if f is None:
        raise HTTPException(status_code=404, detail=f"Session not found: {session_id}")
    return {
        "session_id": session_id,
        "session_name": finder.read_session_name(f) or "<no session name>",
        "file": str(f),
    }


# How close two candidate sessions' mtimes have to be before "most recently
# modified" is treated as too ambiguous to guess -- see
# _resolve_target_session. Env-overridable so it can be tuned without a
# code change if real-world concurrent-session usage needs it.
_AMBIGUOUS_SESSION_WINDOW_SECONDS = float(
    os.environ.get("AIBACLAUDEPROMPTS_AMBIGUOUS_SESSION_WINDOW_SECONDS", "30")
)


def _resolve_target_session(project: Optional[str], session_id: Optional[str]) -> dict:
    """Session lookup for the MCP usage tools. An explicit session_id is
    exact; otherwise resolve "current" by recency (the most recently
    modified .jsonl, optionally narrowed to one project) rather than
    trying to decode a cwd into Claude's ~/.claude/projects/ directory
    naming scheme, which isn't documented or reversible anywhere in this
    repo (project_display_name just returns the raw dirname).

    Recency-resolution is only trustworthy when there's a clear winner. If
    the top two candidates' mtimes are within
    _AMBIGUOUS_SESSION_WINDOW_SECONDS of each other, two sessions are
    plausibly being worked on concurrently right now -- refuse to guess
    and raise instead of silently picking one (this is exactly how a real
    incident happened: two Claude Code sessions open on the same project,
    both actively appended to within ~1s of each other, "most recent"
    silently picked the wrong one and save_cost wrote a sidecar under the
    wrong session's identity). A single session's own repeated writes
    never trigger this -- only one file per session_id is ever a
    candidate; it only fires when a second, genuinely distinct session
    was also just touched."""
    if session_id:
        return _session_by_id(session_id)
    projects = [_project_by_name(project)] if project else finder.get_projects()
    candidates = [s for p in projects for s in finder.get_sessions(p)]
    if not candidates:
        raise HTTPException(status_code=404, detail="No sessions found")
    ranked = sorted(
        candidates, key=lambda s: Path(s["file"]).stat().st_mtime, reverse=True
    )
    if len(ranked) > 1:
        top_mtime = Path(ranked[0]["file"]).stat().st_mtime
        runner_up_mtime = Path(ranked[1]["file"]).stat().st_mtime
        gap = top_mtime - runner_up_mtime
        if gap < _AMBIGUOUS_SESSION_WINDOW_SECONDS:
            log.info(
                "resolve_target_session: ambiguous recency -- %s and %s were "
                "both modified within %.1fs of each other (threshold %.1fs), "
                "refusing to guess",
                ranked[0]["session_id"],
                ranked[1]["session_id"],
                gap,
                _AMBIGUOUS_SESSION_WINDOW_SECONDS,
            )
            raise HTTPException(
                status_code=400,
                detail=(
                    "Multiple sessions were modified within "
                    f"{_AMBIGUOUS_SESSION_WINDOW_SECONDS:.0f}s of each other -- "
                    f"most recent: '{ranked[0]['session_name']}' "
                    f"[{ranked[0]['session_id']}], next: "
                    f"'{ranked[1]['session_name']}' [{ranked[1]['session_id']}]. "
                    "Refusing to guess which is 'current'. Pass an explicit "
                    "session_id (reuse one you already resolved earlier in "
                    "this conversation, e.g. from a prior check_saved_cost/"
                    "check_checkpoint_cost/list_sessions call, if you have "
                    "one) or a project to narrow the match."
                ),
            )
    return ranked[0]


_CLAUDE_JSON_PATH = Path.home() / ".claude.json"


def _claude_json_last_cost_for_session(session_id: str) -> Optional[dict]:
    """Cross-reference Claude Code's own per-project cost checkpoint
    (written to ~/.claude.json on session end/backgrounding) against a
    session id, by matching lastSessionId -- this sidesteps decoding the
    project-dirname encoding entirely. Returns None if ~/.claude.json
    isn't present (e.g. the optional Docker bind mount for it wasn't set
    up) or no project checkpoint matches this exact session yet (the
    field lags a still-running session until its next checkpoint)."""
    import json as _json

    try:
        data = _json.loads(_CLAUDE_JSON_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    for project in data.get("projects", {}).values():
        if project.get("lastSessionId") == session_id:
            return {
                "last_cost": project.get("lastCost"),
                "last_start_time": project.get("lastStartTime"),
                "last_duration_ms": project.get("lastDuration"),
            }
    return None


_STATUSLINE_COST_DIR = Path.home() / ".claude" / "statusline-cost"


def _statusline_live_cost_for_session(session_id: str) -> Optional[dict]:
    """The live $ cost this machine's statusline hook last saw for this
    exact session -- see STATUSLINE_NOTES.md. Claude Code re-renders the
    statusline after every assistant message (and a few other events),
    each time piping the session's live cost.total_cost_usd to the
    configured statusline script on stdin; ~/.claude/statusline-command.sh
    on this machine additionally writes that number to
    ~/.claude/statusline-cost/<session_id>.json as a side effect, which is
    the ONLY place Claude Code's true live in-process cost ever lands on
    disk (it is never checkpointed to ~/.claude.json until session end/
    backgrounding -- see _claude_json_last_cost_for_session). Returns None
    if the statusline hasn't fired for this session yet, or this machine's
    statusline-command.sh doesn't have the write-out (e.g. a fresh install
    that hasn't been set up per STATUSLINE_NOTES.md)."""
    f = _STATUSLINE_COST_DIR / f"{session_id}.json"
    if not f.exists():
        return None
    import json as _json

    try:
        data = _json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return {
        "cost_usd": data.get("cost_usd"),
        "rate_limits": data.get("rate_limits"),
        "updated_at": data.get("updated_at"),
    }


def _epoch_to_iso(v) -> Optional[str]:
    from datetime import datetime, timezone

    try:
        return datetime.fromtimestamp(float(v), tz=timezone.utc).isoformat(timespec="seconds")
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def _statusline_live_quota_for_session(session_id: str) -> Optional[dict]:
    """Live subscription plan quota for this session, from the
    ``rate_limits`` object the statusline script copies out of Claude
    Code's statusline JSON into ~/.claude/statusline-cost/<id>.json (see
    STATUSLINE_NOTES.md). Claude Code only sends ``rate_limits`` to
    claude.ai Pro/Max/Ultra subscribers (and gateway users with a spend
    limit), and only after the session's first API response -- so this is
    None for API billing, for statusline scripts older than the
    rate_limits write-out, and for sessions that haven't rendered yet.
    No paste needed: this is the automatic counterpart of /usage's
    "Current session / Current week" bars."""
    live = _statusline_live_cost_for_session(session_id)
    rl = live.get("rate_limits") if live else None
    if not isinstance(rl, dict):
        return None

    def window(key: str) -> Optional[dict]:
        w = rl.get(key)
        if not isinstance(w, dict):
            return None
        return {
            "used_percentage": w.get("used_percentage"),
            "resets_at": _epoch_to_iso(w.get("resets_at")),
        }

    return {
        "five_hour": window("five_hour"),
        "seven_day": window("seven_day"),
        "updated_at": live.get("updated_at"),
    }


def _mcp_detect_process_restart(session: dict, checkpoint: Optional[dict]) -> bool:
    """True only when we have unambiguous proof a different Claude Code
    process has checkpointed since the last MCP-originated /cost save --
    the current checkpoint's last_start_time differs from the
    Process Start recorded in the latest existing sidecar. This can't
    catch every reset (Claude Code only checkpoints on session end/
    backgrounding, so a live-counter reset with no new checkpoint yet is
    invisible here too -- same limitation _enrich_with_cumulative's
    drop-only heuristic has), but when it *does* fire there's no
    ambiguity: a different process wrote that checkpoint, so this capture
    must be a fresh segment even if its raw value reads higher than the
    last one (the case the drop heuristic alone would miss). Returns
    False (not True) when either timestamp is unavailable, to avoid
    forcing a reset off a missing baseline."""
    if not checkpoint or checkpoint.get("last_start_time") is None:
        return False
    latest = combined_mod._find_latest_sidecar(Path(session["file"]), "cost")
    if latest is None:
        return False
    previous_start = combined_mod.parse_process_start_from_cost_file(latest)
    if previous_start is None:
        return False
    return checkpoint["last_start_time"] != previous_start


def _mcp_detect_duplicate_total(
    session: dict, new_total: Optional[float], kind: str = "cost"
) -> bool:
    """True when new_total exactly matches the latest existing capture's
    parsed total -- a strong signal this is a stale/carried-over figure
    rather than a genuine fresh /cost reading (real cumulative spend
    essentially never lands on the identical cent twice). Guards against
    an agent (or human) re-saving an old total under the mistaken
    impression it reflects current spend -- see _mcp_save_cost. kind is
    the sidecar kind to compare against ("cost" or "usage" -- the latter
    for _mcp_save_subscription_usage)."""
    if new_total is None:
        return False
    latest = combined_mod._find_latest_sidecar(Path(session["file"]), kind)
    if latest is None:
        return False
    prev_total = combined_mod.parse_total_from_cost_file(latest)
    return prev_total is not None and abs(prev_total - new_total) < 1e-9


def _file_meta(p: Path) -> dict:
    st = p.stat()
    return {
        "name": p.name,
        "path": str(p),
        "size": st.st_size,
        "mtime": st.st_mtime,
    }


_COST_SAVED_AT_RE = re.compile(r"^Saved at:\s*(\S+)\s*$", re.MULTILINE)


def _cost_saved_at(cost_file: Path) -> float:
    """Epoch-seconds save-time for a cost sidecar. Prefers the
    ``Saved at: <ISO>`` header *only when* it carries an explicit
    timezone (suffix ``Z`` or ``±HH:MM``), because Python's
    ``.timestamp()`` interprets a naive ISO string in the *current*
    process's local TZ — which silently skews by hours when the host
    (e.g. Europe/Warsaw) saved the file and a UTC Docker container
    parses it. For naive timestamps or a missing header line, falls
    back to ``st_mtime``; on Linux Docker bind-mounts host mtimes are
    preserved, so this is correct. Final fallback is 0.0. New saves
    are written with explicit UTC (``+00:00``) by
    ``cost_mod.save_cost_to_file`` so the content path is unambiguous
    going forward."""
    from datetime import datetime as _dt

    try:
        with cost_file.open("r", encoding="utf-8", errors="ignore") as fh:
            head = fh.read(2048)
        match = _COST_SAVED_AT_RE.search(head)
        if match:
            parsed = _dt.fromisoformat(match.group(1).replace("Z", "+00:00"))
            if parsed.tzinfo is not None:
                return parsed.timestamp()
            # Naive ISO → ambiguous TZ; fall through to mtime instead
            # of risking a multi-hour skew between host and container.
    except (OSError, ValueError):
        pass
    try:
        return cost_file.stat().st_mtime
    except OSError:
        return 0.0


def _cost_file_meta(p: Path) -> dict:
    """Like ``_file_meta`` but the ``mtime`` field reflects the cost
    capture time from the file's ``Saved at:`` header (see
    ``_cost_saved_at``). Used everywhere a cost sidecar's FileMeta is
    returned to the UI so the displayed save-time matches the
    stale-detection comparison point. Also adds ``saved_via`` (``"mcp"``
    or ``None``) so the UI can badge captures saved through the MCP
    server's save_cost tool, distinct from the web UI's paste box."""
    meta = _file_meta(p)
    meta["mtime"] = _cost_saved_at(p)
    meta["saved_via"] = combined_mod.parse_saved_via_from_cost_file(p)
    return meta


def _sidecar_file_meta(p: Path) -> dict:
    """``_file_meta`` with the ``mtime`` resolved from the ``Saved at:``
    header the same way ``_cost_file_meta`` does. ``_cost_saved_at`` is
    kind-agnostic (it only reads the header), so usage/status sidecars —
    written with the same UTC header — get the same unambiguous save-time."""
    meta = _file_meta(p)
    meta["mtime"] = _cost_saved_at(p)
    return meta


def _count_user_prompts_after(jsonl_path: Path, after_ts: float) -> int:
    """Count real user prompts in a .jsonl whose timestamp is later than
    after_ts (epoch seconds). Uses finder.prompt_text_from_record, so the
    filtering (meta/peer records, system-injected '<' blocks, pasted-content
    unwrapping) matches finder.extract_user_prompts exactly."""
    import json as _json
    from datetime import datetime as _dt

    count = 0
    try:
        with jsonl_path.open("r", encoding="utf-8", errors="ignore") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = _json.loads(line)
                except _json.JSONDecodeError:
                    continue
                if obj.get("type") != "user":
                    continue
                ts_str = obj.get("timestamp")
                if not isinstance(ts_str, str):
                    continue
                try:
                    ts = _dt.fromisoformat(ts_str.replace("Z", "+00:00")).timestamp()
                except ValueError:
                    continue
                if ts <= after_ts:
                    continue
                if finder.prompt_text_from_record(obj):
                    count += 1
    except OSError:
        return 0
    return count


# ---------------------------------------------------------------------------
# request models
# ---------------------------------------------------------------------------

def _compute_cost_staleness(session_file: Path, cost_file: Optional[Path]) -> dict:
    """Shared staleness logic used by both the sessions list and the
    cost endpoint, so saving /cost in the detail view immediately
    clears the warning banner without waiting for a sessions reload.

    A subscription ``/usage`` capture counts as a spend capture too, so
    the freshness reference is the newer of the latest cost and usage
    sidecars. This is mode-agnostic, like the UI's merged cost box: a
    session with only usage captures is never flagged "no /cost saved"."""
    usage_file = combined_mod._find_latest_sidecar(session_file, "usage")
    if usage_file is not None and (
        cost_file is None or _cost_saved_at(usage_file) > _cost_saved_at(cost_file)
    ):
        cost_file = usage_file
    prompts_after_cost = 0
    cost_missing = False
    if cost_file is not None:
        cost_mtime = _cost_saved_at(cost_file)
        if cost_mtime > 0:
            prompts_after_cost = _count_user_prompts_after(session_file, cost_mtime)
    else:
        # No cost ever saved: treat every real user prompt as "after cost"
        # so the same > 1 threshold applies symmetrically.
        prompts_after_cost = len(finder.extract_user_prompts(session_file))
        cost_missing = prompts_after_cost > 1
    return {
        "prompts_after_cost": prompts_after_cost,
        "cost_missing": cost_missing,
        "cost_stale": cost_file is not None and prompts_after_cost > 1,
    }


def _enrich_with_cumulative(
    files: list[dict],
) -> tuple[list[dict], Optional[float]]:
    """Compute per-capture cumulative cost across a chronological list of
    cost sidecars.

    Claude's ``/cost`` reports the *cumulative* total for a continuous
    session — each capture already includes everything spent before it.
    So within a continuous run only the *increase* is new spend: a
    capture whose raw total is ``>=`` the previous one contributes just
    the delta ``raw - prev_raw``. The first capture, and any capture
    whose raw total *dropped* vs the previous one (a session reset via
    ``/clear``, ``/compact``, or a fresh process — ``/cost`` counts from
    ~0 again), starts a fresh segment and contributes its full raw
    value. The result equals the sum of each continuous segment's final
    value.

    Two things make a capture start a fresh segment (full raw rather than
    delta): the cost *dropped* vs the previous capture (``segment_reset``,
    auto-detected), or the user explicitly marked it (``forced_reset``,
    from the ``Segment: reset`` sidecar header). The latter covers a reset
    hidden behind an *ascending* cost — a fresh process restarted ``/cost``
    at ~0 but the new total still reads higher than the last capture, so a
    cost-drop is never visible.

    Each input dict must carry a ``total`` (float or None) and may carry
    ``forced_reset`` (bool). The output adds ``cumulative``,
    ``segment_reset`` (cost dropped), and ``forced_reset`` (user-marked)
    to each. Returns the enriched list (same order) and the final
    cumulative total (None if no file had a parseable total)."""
    enriched: list[dict] = []
    running = 0.0
    prev_raw: Optional[float] = None
    saw_any = False
    for f in files:
        raw = f.get("total")
        forced = bool(f.get("forced_reset"))
        out = dict(f)
        if raw is None:
            out["cumulative"] = round(running, 6) if saw_any else None
            out["segment_reset"] = False
            out["forced_reset"] = forced
            enriched.append(out)
            continue
        dropped = prev_raw is not None and raw < prev_raw
        is_reset = forced or dropped
        # First capture or a reset (auto-detected drop, or user-marked
        # fresh segment) contributes its full raw; a continuous capture
        # only adds its increase since /cost is already cumulative.
        contribution = raw if (prev_raw is None or is_reset) else raw - prev_raw
        running += contribution
        saw_any = True
        out["cumulative"] = round(running, 6)
        out["segment_reset"] = dropped
        out["forced_reset"] = forced
        prev_raw = raw
        enriched.append(out)
    final = round(running, 6) if saw_any else None
    return enriched, final


def _cumulative_cost_for_session(session: dict) -> Optional[float]:
    """Cumulative cost for a session — segment-summed across every saved
    /cost sidecar (chronological by filename): the increase within a
    continuous run, the full raw after a reset. Returns None if no cost
    file has a parseable total. See ``_enrich_with_cumulative`` for the
    rule."""
    files = cost_mod.list_saved_cost_files(session)
    if not files:
        return None
    parsed = [
        {
            "total": combined_mod.parse_total_from_cost_file(p),
            "forced_reset": combined_mod.parse_segment_reset_from_cost_file(p),
        }
        for p in files
    ]
    _, total = _enrich_with_cumulative(parsed)
    return total


def _cumulative_usage_cost_for_session(session: dict) -> Optional[float]:
    """Cumulative *notional* cost for a session across every saved /usage
    sidecar, accounted exactly like ``_cumulative_cost_for_session``. /usage's
    "Total cost" line is the same cumulative-within-a-session figure /cost
    reports (``save_usage_to_file`` writes the identical ``Total cost
    (parsed): $X`` header), so the existing parsers and
    ``_enrich_with_cumulative`` are reused as-is — no usage-specific parsing
    needed."""
    files = usage_mod.list_saved_usage_files(session)
    if not files:
        return None
    parsed = [
        {
            "total": combined_mod.parse_total_from_cost_file(p),
            "forced_reset": combined_mod.parse_segment_reset_from_cost_file(p),
        }
        for p in files
    ]
    _, total = _enrich_with_cumulative(parsed)
    return total


class PasteBody(BaseModel):
    text: str
    # Cost-save only: mark this capture as a fresh session segment so its
    # full total is counted (a reset hidden behind an ascending cost).
    # Ignored by the prompts/context/usage/status save endpoints that reuse
    # this model.
    segment_reset: bool = False
    # Cost-save only, MCP-set (the web UI never sends these): provenance
    # ("mcp") and the Claude Code process-start timestamp seen at save
    # time, both written through to the sidecar by cost_mod.save_cost_to_file
    # -- see _mcp_save_cost / _mcp_detect_process_restart in the MCP
    # section below. Also ignored by the non-cost save endpoints.
    saved_via: Optional[str] = None
    recorded_process_start: Optional[float] = None


class SettingsBody(BaseModel):
    tracking_mode: str


# ── report ─────────────────────────────────────────────────────────────────
# Body for the user-configurable "Generate report" feature in the Projects
# screen. Every field is optional with a sensible default so the
# client-side UI can POST the bare minimum (a project list) and rely on
# the backend to fill in "all sections, all-time, default format" — the
# preview endpoint echoes the resolved config back so the user can confirm
# what's about to download.
class ReportConfigBody(BaseModel):
    # Empty list = every project (the modal's "All projects" toggle).
    # Otherwise a list of project display names (the raw
    # `finder.project_display_name(p)` value, since that's what the
    # Projects screen already shows the user).
    projects: list[str] = []
    # Date-range filter on session .jsonl mtime. "all" = no filter;
    # "7d" / "30d" = last N days; "custom" requires from/to as ISO
    # date strings (YYYY-MM-DD, inclusive at the day boundary, server
    # local time isn't a concern because we treat them as naive
    # UTC-stamped instants at 00:00:00). Anything else is rejected.
    date_range: str = "all"
    from_date: Optional[str] = None
    to_date: Optional[str] = None
    # Sections to include. Each is a boolean; missing = True. The names
    # are the keys the UI checks in its config modal — keep the snake_case
    # stable so renaming would be a coordinated frontend+backend change.
    sections: dict = {}
    # PDF visual theme: "light" (default) or "dark". The web UI is
    # dark by default; the generated PDF is light by default because
    # a print-friendly white background looks better on paper and in
    # email clients. The two defaults are independent — UI = dark,
    # PDF = light.
    theme: Optional[str] = None


# ---------------------------------------------------------------------------
# routes
# ---------------------------------------------------------------------------

@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "version": APP_VERSION,
        "claude_projects_dir": str(finder.CLAUDE_PROJECTS_DIR),
        "claude_projects_dir_exists": finder.CLAUDE_PROJECTS_DIR.exists(),
    }


@app.get("/settings")
def get_settings() -> dict:
    return _load_settings()


@app.put("/settings")
def put_settings(body: SettingsBody) -> dict:
    if body.tracking_mode not in TRACKING_MODES:
        raise HTTPException(
            status_code=400,
            detail=f"tracking_mode must be one of {list(TRACKING_MODES)}",
        )
    settings = _load_settings()
    settings["tracking_mode"] = body.tracking_mode
    try:
        _save_settings(settings)
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to persist settings: {exc}"
        ) from exc
    return settings


def _project_cost_rollup(p: Path) -> dict:
    """Segment-aware $ cost + /usage notional cost, summed across every
    session in one project. Shared by list_projects (every project) and
    check_total_cost (one project, resolved from "current")."""
    sessions = finder.get_sessions(p)
    total = 0.0
    any_cost = False
    usage_total = 0.0
    any_usage = False
    # Sessions sharing a name (forks / title stubs) read the same sidecar
    # set — count it once, via the group owner. See _cost_groups.
    owner_of = _cost_groups(sessions)
    for s in sessions:
        if owner_of[s["session_id"]] != s["session_id"]:
            continue
        # Per-session cost is segment-summed across ALL its cost
        # sidecars (delta within a continuous run, full raw after a
        # reset), not just the latest raw value — see
        # _enrich_with_cumulative for why.
        cum = _cumulative_cost_for_session(s)
        if cum is not None:
            total += cum
            any_cost = True
        # Same accounting for /usage's notional cost — see
        # _cumulative_usage_cost_for_session.
        usage_cum = _cumulative_usage_cost_for_session(s)
        if usage_cum is not None:
            usage_total += usage_cum
            any_usage = True
    return {
        "name": p.name,
        "display": finder.project_display_name(p),
        "path": str(p),
        "session_count": len(sessions),
        "cost": round(total, 6) if any_cost else None,
        "usage_cost": round(usage_total, 6) if any_usage else None,
    }


@app.get("/projects")
def list_projects() -> list[dict]:
    return [_project_cost_rollup(p) for p in finder.get_projects()]


def _session_usage_summary(session: dict) -> Optional[dict]:
    """Compact /usage snapshot for the sessions list: cumulative notional
    cost (segment-summed across every capture, same delta/reset accounting
    as /cost — see ``_cumulative_usage_cost_for_session``) plus the
    session/week quota % from the latest capture (point-in-time, not
    cumulative). None when no /usage sidecar exists or it didn't parse."""
    session_file = Path(session["file"])
    usage_file = combined_mod._find_latest_sidecar(session_file, "usage")
    if usage_file is None:
        return None
    u = combined_mod.parse_usage_from_usage_file(usage_file)
    if u is None:
        return None
    return {
        "total_cost": _cumulative_usage_cost_for_session(session),
        "session_percent": u.get("session_percent"),
        "week_percent": u.get("week_percent"),
    }


def _enrich_session(s: dict) -> dict:
    """Populate cost/staleness/mtime/usage fields on a session dict in
    place. Shared by the sessions list endpoint and the Excel export so
    both report identical numbers."""
    session_file = Path(s["file"])
    cost_file = combined_mod._find_latest_sidecar(session_file, "cost")
    s["cost"] = _cumulative_cost_for_session(s)
    try:
        s["mtime"] = session_file.stat().st_mtime
    except OSError:
        s["mtime"] = 0.0
    # Allow one trailing prompt after /cost (the user's "bye"/exit
    # line). Two or more means real work happened post-capture → cost
    # is stale. Same threshold applies symmetrically when no cost has
    # ever been saved (cost_missing).
    s.update(_compute_cost_staleness(session_file, cost_file))
    # Subscription usage summary for this session: cumulative notional
    # cost (same delta/reset accounting as $ cost) plus latest quota %.
    # The UI sums this with `s["cost"]` rather than switching between
    # them — see _session_usage_summary. None when no /usage captured.
    s["usage"] = _session_usage_summary(s)
    return s


def _scan_session_links(jsonl_path: Path) -> dict:
    """Cheap one-pass scan of a session .jsonl for fork/stub signals.

    - ``continued_in``: Claude Code appends a ``{"type":"continued-in",
      "continuedInSessionId": <child>}`` record to a session when it is
      continued under a new id (fork/resume). The child copies the parent's
      history and keeps its custom title.
    - ``has_messages``: False for "title stubs" — tiny .jsonl files holding
      only ``custom-title``/``ai-title``/``mode`` records and no user or
      assistant message (left behind by resume/rename).
    Substring pre-checks keep this from JSON-parsing every line."""
    continued_in: Optional[str] = None
    has_messages = False
    try:
        with jsonl_path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if not has_messages and (
                    '"type":"user"' in line or '"type":"assistant"' in line
                ):
                    has_messages = True
                if '"continued-in"' in line:
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if obj.get("type") == "continued-in" and obj.get("continuedInSessionId"):
                        continued_in = obj["continuedInSessionId"]
    except OSError:
        pass
    return {"continued_in": continued_in, "has_messages": has_messages}


def _cost_groups(sessions: list[dict]) -> dict[str, str]:
    """Map every session id in ONE project to the id of its cost-group owner.

    Cost/usage sidecars are keyed by sanitized session *name*, not id
    (``<name>_cost_<ts>.txt``), so every session sharing a name reads the
    exact same sidecar set. That happens whenever Claude Code continues a
    session under a new id (the fork keeps the custom title) or leaves a
    title-only stub behind. Summing each session's cost would count the same
    captures once per member, so exactly one member — the owner — carries the
    cost; the rest are reported as ``cost_counted_in`` the owner.

    Owner = a member with real messages (stubs never own) and the newest
    .jsonl mtime (the tip of a fork chain, where /cost gets saved)."""
    groups: dict[str, list[dict]] = {}
    for s in sessions:
        groups.setdefault(finder.sanitize_filename(s["session_name"]), []).append(s)
    owner_of: dict[str, str] = {}
    for members in groups.values():
        if len(members) == 1:
            owner_of[members[0]["session_id"]] = members[0]["session_id"]
            continue

        def rank(s: dict) -> tuple:
            p = Path(s["file"])
            try:
                mtime = p.stat().st_mtime
            except OSError:
                mtime = 0.0
            return (_scan_session_links(p)["has_messages"], mtime)

        owner = max(members, key=rank)["session_id"]
        for s in members:
            owner_of[s["session_id"]] = owner
    return owner_of


def _annotate_session_links(sessions: list[dict]) -> list[dict]:
    """Add fork/duplicate fields to already-enriched sessions of ONE project
    and blank the cost of non-owner group members so every sum over the
    list (sessions screen total, export, report, /projects) counts a shared
    sidecar set once. Fields added to every session:

    - ``continued_in`` / ``continued_from``: fork chain links (session ids)
      from Claude Code's ``continued-in`` record.
    - ``is_stub``: title-only .jsonl with no messages.
    - ``shares_cost_with``: other session ids reading the same sidecars.
    - ``cost_counted_in``: owner id when this session's cost is counted
      there instead (its own ``cost``/``usage`` are then None and its
      stale/missing warnings are cleared — the owner carries them)."""
    owner_of = _cost_groups(sessions)
    members_of: dict[str, list[str]] = {}
    for sid, owner in owner_of.items():
        members_of.setdefault(owner, []).append(sid)
    links = {s["session_id"]: _scan_session_links(Path(s["file"])) for s in sessions}
    continued_from = {
        child: parent
        for parent, info in links.items()
        if (child := info["continued_in"])
    }
    for s in sessions:
        sid = s["session_id"]
        owner = owner_of[sid]
        s["continued_in"] = links[sid]["continued_in"]
        s["continued_from"] = continued_from.get(sid)
        s["is_stub"] = not links[sid]["has_messages"]
        s["shares_cost_with"] = [m for m in members_of[owner] if m != sid]
        s["cost_counted_in"] = owner if owner != sid else None
        if owner != sid:
            s["cost"] = None
            s["usage"] = None
            s["cost_stale"] = False
            s["cost_missing"] = False
    return sessions


@app.get("/projects/{project_name}/sessions")
def list_sessions(project_name: str) -> list[dict]:
    project = _project_by_name(project_name)
    sessions = finder.get_sessions(project)
    for s in sessions:
        _enrich_session(s)
    return _annotate_session_links(sessions)


_EXPORT_HEADERS = [
    "Project",
    "Session Name",
    "Session ID",
    "Cost ($)",
    "Cost Stale",
    "Modified (UTC)",
    "Usage Cost ($)",
    "Usage Session %",
    "Usage Week %",
    "Cost Counted In",
]


def _export_session_rows() -> list[list]:
    """One row per session across every project, in _EXPORT_HEADERS order.
    Reuses _enrich_session so both the .xlsx and .csv exports match what
    the sessions list endpoint/UI already show — no separate accounting."""
    from datetime import datetime, timezone

    rows = []
    for project in finder.get_projects():
        display = finder.project_display_name(project)
        project_sessions = finder.get_sessions(project)
        for s in project_sessions:
            _enrich_session(s)
        _annotate_session_links(project_sessions)
        for s in project_sessions:
            usage = s.get("usage") or {}
            mtime = s.get("mtime")
            modified = (
                datetime.fromtimestamp(mtime, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
                if mtime
                else ""
            )
            rows.append(
                [
                    display,
                    s.get("session_name"),
                    s.get("session_id"),
                    s.get("cost"),
                    bool(s.get("cost_stale")),
                    modified,
                    usage.get("total_cost"),
                    usage.get("session_percent"),
                    usage.get("week_percent"),
                    # Fork/stub sharing a name with another session: its
                    # cost is counted on that session's row instead.
                    s.get("cost_counted_in") or "",
                ]
            )
    return rows


def _export_filename(ext: str) -> str:
    # "aibastion_" prefix distinguishes this file from any other export a
    # user might have downloaded, once it's sitting in a Downloads folder.
    from datetime import datetime, timezone

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    return f"aibastion_sessions_{stamp}.{ext}"


def _build_sessions_workbook(rows: list[list]) -> Workbook:
    """Shared .xlsx builder for the REST route and the export_sessions_xlsx
    MCP tool, so both produce byte-identical output for the same rows."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Sessions"
    ws.append(_EXPORT_HEADERS)
    for row in rows:
        ws.append(row)
    for i, header in enumerate(_EXPORT_HEADERS, start=1):
        ws.column_dimensions[get_column_letter(i)].width = max(14, len(header) + 2)
    return wb


def _write_sessions_csv(f, rows: list[list]) -> None:
    """Shared .csv writer for the REST route and the export_sessions_csv
    MCP tool. f is any writable text file-like object (StringIO for the
    route, a real file for the MCP tool)."""
    writer = csv.writer(f)
    writer.writerow(_EXPORT_HEADERS)
    writer.writerows(rows)


def _resolve_export_path(output_path: Optional[str], ext: str) -> Path:
    """Where an MCP export tool should write its file. This MCP server is
    local-run-only (see CLAUDE.md), so writing straight to a path on this
    machine is the natural equivalent of the browser download the REST
    /export/sessions.* routes produce for the web UI.

    output_path may be an exact file path, or an existing directory (a
    timestamped filename is generated for you, same scheme as the REST
    routes' Content-Disposition). Omitted: ~/Downloads if it exists, else
    the home directory.
    """
    if output_path:
        path = Path(output_path).expanduser()
        return path / _export_filename(ext) if path.is_dir() else path
    downloads = Path.home() / "Downloads"
    base = downloads if downloads.is_dir() else Path.home()
    return base / _export_filename(ext)


@app.get("/export/sessions.xlsx")
def export_sessions_excel() -> Response:
    """Every session across every project as a single .xlsx, for offline
    analysis."""
    from io import BytesIO

    buf = BytesIO()
    _build_sessions_workbook(_export_session_rows()).save(buf)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{_export_filename("xlsx")}"'},
    )


@app.get("/export/sessions.csv")
def export_sessions_csv() -> Response:
    """Same rows as export_sessions_excel, as CSV."""
    from io import StringIO

    buf = StringIO()
    _write_sessions_csv(buf, _export_session_rows())
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{_export_filename("csv")}"'},
    )


@app.get("/projects/{project_name}/stats")
def project_stats(project_name: str) -> dict:
    # On-demand analytics over the project's .jsonl transcripts (agent
    # usage + broad activity). Scanned only when this endpoint is hit so
    # the /projects list stays fast — see claude_project_stats.
    project = _project_by_name(project_name)
    return stats_mod.compute_project_stats(project)


# ── report (PDF, configurable) ────────────────────────────────────────────
# User-facing "Generate report" feature. Three entry points share the
# same builder and section list:
#   - "Generate report" in the Projects screen header
#   - "PDF" button in each row of the Sessions screen
#   - "Generate report" at the top of the Session Detail screen
# The first opens the full config modal (scope, date range, sections);
# the last two pre-scope the report to the current session so the user
# gets a one-click download of "this session as a PDF". All three
# return a single .pdf file with the standard
# `Content-Disposition: attachment; filename="aibastion_report_<UTC>.pdf"`
# contract — the same CORS `expose_headers` already configured on
# the app's CORSMiddleware exposes that header to the browser, so
# the download saves with the right filename.

# Canonical section list — drives both the per-section builders and
# the UI's modal checkboxes. Adding a new section = adding a builder
# here + extending _REPORT_SECTIONS + adding a checkbox in
# frontend/src/components/ReportConfigModal.tsx. Coordinated change
# on both sides; no partial states.
_REPORT_SECTION_KEYS = (
    "session_overview",
    "api_costs",
    "subscription_costs",
    "subscription_usage",
    "cost_history",
    "prompts",
    "context",
)
# Default short customer PDF: ONLY the session_overview section.
# Every other section is opt-in (the modal's section checkboxes let
# the user re-enable them for a more detailed report). This keeps
# the default PDF as a one-page summary — just the cover stats +
# a session table — per the user spec ("very short summary for
# customer"). The "uncheck some / check more" UX is the way to opt
# back into the detail-heavy sections.
_REPORT_SECTION_DEFAULTS = {k: False for k in _REPORT_SECTION_KEYS}
_REPORT_SECTION_DEFAULTS["session_overview"] = True


def _resolve_report_sections(body_sections: dict) -> dict:
    """Merge the request's section flags onto the defaults. Unknown keys
    in the body are silently dropped so a future frontend can opt into
    new sections without breaking an older backend."""
    merged = dict(_REPORT_SECTION_DEFAULTS)
    for k, v in (body_sections or {}).items():
        if k in merged:
            merged[k] = bool(v)
    return merged


def _resolve_report_date_range(
    date_range: str, from_date: Optional[str], to_date: Optional[str]
) -> tuple[Optional[float], Optional[float]]:
    """Translate the modal's date_range string into (from_ts, to_ts)
    epoch seconds, both inclusive. Returns (None, None) for "all" so
    the caller skips the mtime filter. Raises HTTPException(400) on
    unknown values or a custom range missing a from/to, so the user
    gets a useful error rather than a silent "empty report" download.
    """
    from datetime import datetime, timezone, timedelta

    if date_range == "all":
        return (None, None)
    if date_range in ("7d", "30d"):
        days = 7 if date_range == "7d" else 30
        now = datetime.now(timezone.utc)
        start = now - timedelta(days=days)
        return (start.timestamp(), now.timestamp())
    if date_range == "custom":
        if not from_date or not to_date:
            raise HTTPException(
                status_code=400,
                detail="date_range='custom' requires both from_date and to_date",
            )
        try:
            f = datetime.strptime(from_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            t = datetime.strptime(to_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"from_date/to_date must be YYYY-MM-DD: {exc}",
            ) from exc
        # Inclusive end-of-day so a "2025-01-01 → 2025-01-01" range
        # still picks up sessions modified any time on Jan 1.
        t_end = t.replace(hour=23, minute=59, second=59, microsecond=999000)
        return (f.timestamp(), t_end.timestamp())
    raise HTTPException(
        status_code=400,
        detail=f"Unknown date_range: {date_range!r}. Use 'all', '7d', '30d', or 'custom'.",
    )


def _select_report_projects(project_names: list[str]) -> list:
    """Resolve the project list from the request body. Empty list =
    every project. Otherwise: look up each name (display-name match)
    and return them in filesystem order, raising 400 if any name is
    unknown so the user doesn't silently get an empty report."""
    all_projects = finder.get_projects()
    if not project_names:
        return all_projects
    by_display = {finder.project_display_name(p): p for p in all_projects}
    out = []
    missing = []
    for name in project_names:
        if name in by_display:
            out.append(by_display[name])
        else:
            missing.append(name)
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown project(s): {missing}. Available: {sorted(by_display)}",
        )
    return out


def _collect_report_sessions(
    project_names: list[str],
    date_range: str,
    from_date: Optional[str],
    to_date: Optional[str],
    sections: dict,
):
    """Walk every selected project's sessions, filter by mtime, enrich
    once, and return a list shaped for the report writers.

    Returns a tuple of (project_paths, session_dicts, sections_resolved,
    from_ts, to_ts). session_dicts already have cost/usage/overview
    fields populated by _enrich_session, so the per-section builders
    don't need to re-walk the .jsonl.

    Sort order: cost DESCENDING (most expensive first) so the PDF
    puts the highest-spend sessions at the top of the table —
    matches the user's spec ("sort sessions by cost, most expensive
    to less expensive"). Sessions with no recorded cost (cost is
    None) sort to the bottom rather than mixing in with the priced
    rows. Tiebreaker: project name + session id so the order is
    stable across runs."""
    from_ts, to_ts = _resolve_report_date_range(date_range, from_date, to_date)
    sections_resolved = _resolve_report_sections(sections)
    projects = _select_report_projects(project_names)
    out_sessions = []
    for project in projects:
        project_sessions = finder.get_sessions(project)
        for s in project_sessions:
            _enrich_session(s)
        # Blank shared-sidecar duplicates so the report totals count each
        # fork group once (see _annotate_session_links).
        _annotate_session_links(project_sessions)
        for s in project_sessions:
            mtime = s.get("mtime") or 0.0
            if from_ts is not None and mtime < from_ts:
                continue
            if to_ts is not None and mtime > to_ts:
                continue
            out_sessions.append((project, s))
    # Sort by cost descending. None means "no /cost capture saved for
    # this session" — push those to the end. Tuple key: (-cost or
    # 0, project_name, session_id) gives us cost-desc with a stable
    # secondary sort so equal-cost rows stay in alphabetical order
    # across runs.
    out_sessions.sort(
        key=lambda ps: (
            -(ps[1].get("cost") or 0.0),
            finder.project_display_name(ps[0]) or "",
            ps[1].get("session_id") or "",
        )
    )
    return projects, out_sessions, sections_resolved, from_ts, to_ts


def _collect_report_sessions_for_session(session_id: str, sections: dict):
    """Single-session variant of _collect_report_sessions. Resolves the
    session by id, looks up its project, runs the same enrichment
    once, and returns the same shape (projects, sessions, sections,
    from_ts, to_ts) so the PDF builder is identical for both entry
    points. date_range is fixed to "all" because the single-session
    use-case doesn't expose a date filter in the UI (the session is
    what it is)."""
    from datetime import timezone

    sections_resolved = _resolve_report_sections(sections)
    session = _session_by_id(session_id)
    _enrich_session(session)
    project = Path(session["file"]).parent
    # The session's project isn't a finder.Project — it's a raw
    # directory. Build a minimal stand-in that satisfies the builders'
    # only consumer of `project` (finder.project_display_name), which
    # just returns the dirname. Constructing a fake project keeps the
    # PDF builder's signature unchanged.
    class _P:
        def __init__(self, path):
            self.name = path.name

    proj_obj = _P(project)
    return [proj_obj], [(proj_obj, session)], sections_resolved, None, None


# ── section data builders ─────────────────────────────────────────────────
# Each builder returns a list of "rows" whose shape depends on the
# section — most are tabular (for PDF tables), but a couple return
# free-form dicts (prompts, context) that the PDF builder renders as
# cards. Keys MUST match _REPORT_SECTION_KEYS; _REPORT_SECTIONS below
# maps each key to its (title, builder, renderer) tuple.

def _section_session_overview(sessions_with_projects):
    """Compact per-session overview for the customer-summary PDF.
    5 columns: project, session name, modified (date only),
    API cost, subscription cost. Two cost columns so the reader
    can see both modes at a glance — the user spec asked for
    both "api costs and subscription costs" to be visible.

    - `cost` = consolidated API $ (delta-within-segment,
      full-after-reset, matches the UI's session row).
    - `usage.total_cost` = subscription-mode notional $ from the
      latest /usage capture (same accounting the UI shows).
    - No prompt count, no staleness flags, no /usage indicators —
      the "just the basics" the user asked for."""
    from datetime import datetime, timezone

    rows = []
    for project, s in sessions_with_projects:
        mtime = s.get("mtime") or 0.0
        # Date only (no time) — the customer doesn't need hour-level
        # precision, and date-only keeps each row shorter so more
        # sessions fit per page.
        modified = (
            datetime.fromtimestamp(mtime, tz=timezone.utc).strftime("%Y-%m-%d")
            if mtime
            else "—"
        )
        # API $ — consolidated total.
        cost = s.get("cost")
        api_str = f"${cost:.4f}" if cost is not None else "—"
        # Subscription $ — notional from the latest /usage sidecar.
        usage = s.get("usage") or {}
        sub_cost = usage.get("total_cost")
        sub_str = f"${sub_cost:.4f}" if sub_cost is not None else "—"
        rows.append(
            [
                finder.project_display_name(project),
                s.get("session_name") or "—",
                modified,
                api_str,
                sub_str,
            ]
        )
    return rows


def _section_api_costs(sessions_with_projects):
    """3-column compact shape, used when the report includes the
    dedicated API costs section. Kept in the builder registry so
    the user can re-enable it from the modal's section list (the
    default PDF is the minimal "session overview only" — this is
    here for the "I want more detail" toggle)."""
    rows = []
    for project, s in sessions_with_projects:
        cost = s.get("cost")
        rows.append(
            [
                finder.project_display_name(project),
                s.get("session_name") or "—",
                f"${cost:.4f}" if cost is not None else "—",
            ]
        )
    return rows


def _section_subscription_costs(sessions_with_projects):
    """3-column compact shape, scoped to the subscription $ signal.
    Kept in the builder registry for the same opt-in reason as
    _section_api_costs."""
    rows = []
    for project, s in sessions_with_projects:
        usage = s.get("usage") or {}
        tc = usage.get("total_cost")
        rows.append(
            [
                finder.project_display_name(project),
                s.get("session_name") or "—",
                f"${tc:.4f}" if tc is not None else "—",
            ]
        )
    return rows


def _section_subscription_usage(sessions_with_projects):
    # Same data as subscription_costs. Kept for the same opt-in
    # reason; the default PDF excludes it.
    return _section_subscription_costs(sessions_with_projects)


def _section_cost_history(sessions_with_projects):
    """One row per cost capture across every session. Sortable by
    session then capture mtime so the reader can read each session's
    history as a block."""
    from datetime import datetime, timezone

    rows = []
    for project, s in sessions_with_projects:
        for path in cost_mod.list_saved_cost_files(s):
            total = combined_mod.parse_total_from_cost_file(path)
            mtime = path.stat().st_mtime
            rows.append(
                [
                    finder.project_display_name(project),
                    s.get("session_name") or "—",
                    s.get("session_id"),
                    path.name,
                    datetime.fromtimestamp(mtime, tz=timezone.utc).strftime(
                        "%Y-%m-%d %H:%M:%S"
                    ),
                    f"${total:.4f}" if total is not None else "—",
                ]
            )
    rows.sort(key=lambda r: (r[0] or "", r[2] or "", r[4] or ""))
    return rows


def _section_prompts(sessions_with_projects):
    """Returns a list of (project_display, session_name, prompts_list)
    tuples rather than a flat row list — the PDF renderer treats the
    prompt list as a single multi-line cell per session so the
    full text stays readable (a row-per-prompt table would put
    huge walls of text next to tiny metadata columns)."""
    from claude_find_sesion_id import extract_user_prompts

    out = []
    for project, s in sessions_with_projects:
        session_file = Path(s["file"])
        try:
            prompts = extract_user_prompts(session_file)
        except (OSError, ValueError):
            prompts = []
        out.append(
            (
                finder.project_display_name(project),
                s.get("session_name") or "—",
                s.get("session_id"),
                prompts,
            )
        )
    return out


def _section_context(sessions_with_projects):
    """Latest /context capture per session. Parsed from the same
    sidecar file the SessionDetailScreen reads."""
    from datetime import datetime, timezone

    out = []
    for project, s in sessions_with_projects:
        session_file = Path(s["file"])
        latest = combined_mod._find_latest_sidecar(session_file, "context")
        if latest is None:
            out.append(
                (
                    finder.project_display_name(project),
                    s.get("session_name") or "—",
                    s.get("session_id"),
                    None,
                    None,
                    None,
                )
            )
            continue
        usage = combined_mod.parse_usage_from_context_file(latest)
        mtime = latest.stat().st_mtime
        out.append(
            (
                finder.project_display_name(project),
                s.get("session_name") or "—",
                s.get("session_id"),
                latest.name,
                datetime.fromtimestamp(mtime, tz=timezone.utc).strftime(
                    "%Y-%m-%d %H:%M:%S"
                ),
                usage,
            )
        )
    return out


# Section → (title, headers, builder, kind). `kind` is "table" (default)
# or "prompts" / "context" (special renderers that handle large free-form
# text per row). Keys MUST match _REPORT_SECTION_KEYS. The default
# short customer PDF only includes the session_overview section;
# the other sections are kept in the registry so the user can opt
# back in via the modal's section list (e.g. "I want a more
# detailed report with cost history").
_REPORT_SECTIONS = {
    "session_overview": (
        # 5 columns: project, session name, modified (date),
        # API cost, subscription cost. Two cost columns so the
        # reader sees both modes at a glance — the user spec
        # asked for both "api costs and subscription costs" to
        # be visible without flipping between sections.
        "Sessions",
        [
            "Project",
            "Session",
            "Modified",
            "API $",
            "Subscription $",
        ],
        _section_session_overview,
        "table",
    ),
    "api_costs": (
        "API costs",
        [
            "Project",
            "Session",
            "Cost",
        ],
        _section_api_costs,
        "table",
    ),
    "subscription_costs": (
        "Subscription costs",
        [
            "Project",
            "Session",
            "Notional $",
        ],
        _section_subscription_costs,
        "table",
    ),
    "subscription_usage": (
        "Subscription usage",
        [
            "Project",
            "Session",
            "Notional $",
        ],
        _section_subscription_usage,
        "table",
    ),
    "cost_history": (
        "Cost history",
        [
            "Project",
            "Session",
            "Sidecar",
            "Captured",
            "Raw $",
        ],
        _section_cost_history,
        "table",
    ),
    "prompts": (
        "Prompts",
        None,
        _section_prompts,
        "prompts",
    ),
    "context": (
        "Context window",
        None,
        _section_context,
        "context",
    ),
}


def _report_filename() -> str:
    """Distinct prefix from the "sessions" export so a user with both
    kinds of file in their Downloads can tell them apart at a glance.
    Always .pdf — the report is PDF-only."""
    from datetime import datetime, timezone

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    return f"aibastion_report_{stamp}.pdf"


# Color palettes for the PDF. The default is the "short customer
# summary" theme: white background, black body text, with the
# app's brand purple (#7c5cff) used sparingly for the title +
# section headings so the report reads as branded without being
# visually heavy. The "dark" theme is the original dark gray PDF
# kept for callers who still want it. Hex values are inlined (not
# theme vars) because reportlab's color parser doesn't understand
# `var(--color-…)`.
_REPORT_PALETTES = {
    # SHORT CUSTOMER SUMMARY (default). White page, black text, purple
    # used only for the title and section headings. Maximally
    # print/email friendly — looks like a plain Word doc with a
    # colored title bar.
    "light": {
        "page_bg": colors.HexColor("#ffffff"),      # white page
        "panel": colors.HexColor("#ffffff"),         # white table rows (no tint)
        "panel_alt": colors.HexColor("#f6f6f8"),     # very subtle gray for alt rows
        "primary": colors.HexColor("#7c5cff"),       # brand purple — title + headings
        "primary_dim": colors.HexColor("#f0eaff"),   # very light purple — table header tint
        "accent": colors.HexColor("#7c5cff"),        # brand purple (alias)
        "border": colors.HexColor("#d0d0d6"),       # light gray border
        "text": colors.HexColor("#1a1a1a"),         # near-black body text
        "text_dim": colors.HexColor("#6a6a72"),     # dim gray for sub-text
        "success": colors.HexColor("#1f883d"),
        "warning": colors.HexColor("#9a6700"),
        "danger": colors.HexColor("#cf222e"),
    },
    # ORIGINAL DARK. Dark gray background, light text — kept for
    # callers who want the more conventional look. Uses the same
    # purple primary as the light theme so a PDF opened next to
    # the UI still feels like the same product.
    "dark": {
        "primary": colors.HexColor("#7c5cff"),      # theme.colors.accent (purple)
        "primary_dim": colors.HexColor("#2a2255"),   # theme.colors.accentDim (dark)
        "accent": colors.HexColor("#7c5cff"),        # theme.colors.accent (purple)
        "text": colors.HexColor("#e6edf3"),          # theme.colors.text (dark)
        "text_dim": colors.HexColor("#8b949e"),      # theme.colors.textDim (dark)
        "border": colors.HexColor("#2a313c"),        # theme.colors.border (dark)
        "panel": colors.HexColor("#161b22"),         # theme.colors.panel (dark)
        "panel_alt": colors.HexColor("#1c232c"),     # theme.colors.panelAlt (dark)
        "page_bg": colors.HexColor("#0e1116"),        # theme.colors.bg (dark)
        "success": colors.HexColor("#3fb950"),
        "warning": colors.HexColor("#d29922"),
        "danger": colors.HexColor("#f85149"),
    },
}
# "light" (short customer summary — white/black/purple) or
# "dark" (original dark gray). The web UI defaults to light; the
# PDF also defaults to "light" (per user spec — "very short
# summary for customer").
_REPORT_DEFAULT_THEME = "light"


def _report_styles(palette: dict):
    """Build reportlab ParagraphStyles keyed off the same visual
    vocabulary the rest of the app uses. Returns a fresh dict every
    call so callers can mutate without affecting other requests.
    `palette` is one of the dicts in _REPORT_PALETTES (light/dark).

    Sizing note: the default short customer PDF is meant to be a
    SINGLE-PAGE summary. Fonts + line height are intentionally
    compact (smaller than the previous 9pt body / 14pt section
    heading) so more sessions fit on one page. If the report grows
    past one page (e.g. 30+ sessions with the section list
    expanded), the body sections are still readable at this size on
    a printed page."""
    base = getSampleStyleSheet()
    styles = {
        "title": ParagraphStyle(
            "ReportTitle",
            parent=base["Title"],
            fontName="Helvetica-Bold",
            fontSize=18,         # was 22 — smaller, more compact
            leading=22,
            textColor=palette["primary"],  # purple title on white bg
            spaceAfter=2,
        ),
        "subtitle": ParagraphStyle(
            "ReportSubtitle",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9,          # was 11
            leading=12,
            textColor=palette["text_dim"],
            spaceAfter=10,
        ),
        "section": ParagraphStyle(
            "SectionHeading",
            parent=base["Heading1"],
            fontName="Helvetica-Bold",
            fontSize=11,         # was 14
            leading=14,
            textColor=palette["primary"],  # purple section heading
            spaceBefore=8,
            spaceAfter=3,
        ),
        "subsection": ParagraphStyle(
            "SubsectionHeading",
            parent=base["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=9,          # was 11
            leading=12,
            textColor=palette["text"],
            spaceBefore=4,
            spaceAfter=1,
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8,          # was 9
            leading=10,
            textColor=palette["text"],
        ),
        "body_dim": ParagraphStyle(
            "BodyDim",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8,          # was 9
            leading=10,
            textColor=palette["text_dim"],
        ),
        "prompt": ParagraphStyle(
            "Prompt",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8,
            leading=10,
            textColor=palette["text"],
            leftIndent=6,
            bulletIndent=0,
            spaceBefore=1,
            spaceAfter=2,
        ),
        "caption": ParagraphStyle(
            "Caption",
            parent=base["Normal"],
            fontName="Helvetica-Oblique",
            fontSize=7,          # was 8
            leading=9,
            textColor=palette["text_dim"],
            spaceAfter=1,
        ),
    }
    return styles


def _table_style(palette: dict, header_bg=None, body_bg=None):
    """Default table style for the report — primary-tinted header row,
    alternating row tints for readability, thin primary-colored borders
    so the columns feel "owned" by the report's brand color. Caller
    can override header_bg to a different hue for a particular section
    (we use this for the subscription-costs table to nudge the eye).

    Sizing: tight padding (3pt) and small font (7pt body) so more
    rows fit per page on the short customer PDF. The header row is
    bold + 7pt + a tinted background so it still reads as a header
    even at the small size."""
    return TableStyle(
        [
            # Header row
            ("BACKGROUND", (0, 0), (-1, 0), header_bg or palette["primary_dim"]),
            ("TEXTCOLOR", (0, 0), (-1, 0), palette["text"]),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, 0), 7),
            ("ALIGN", (0, 0), (-1, 0), "LEFT"),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 3),
            ("TOPPADDING", (0, 0), (-1, 0), 3),
            # Body rows
            ("BACKGROUND", (0, 1), (-1, -1), body_bg or palette["panel"]),
            ("TEXTCOLOR", (0, 1), (-1, -1), palette["text"]),
            ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
            ("FONTSIZE", (0, 1), (-1, -1), 7),
            ("ALIGN", (0, 1), (-1, -1), "LEFT"),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 1), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 1), (-1, -1), 2),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            # Alternating row tint — every other body row gets a
            # slightly lighter panel so long tables stay readable.
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [
                palette["panel"],
                palette["panel_alt"],
            ]),
            # Border — thin primary so the table feels "owned" by the
            # report's brand color without competing with the text.
            ("BOX", (0, 0), (-1, -1), 0.5, palette["primary"]),
            ("LINEBELOW", (0, 0), (-1, 0), 1, palette["primary"]),
            ("LINEAFTER", (0, 0), (-1, -1), 0.25, palette["border"]),
        ]
    )


def _wrap_table_cell(text, styles, dim=False):
    """Wrap a cell value as a Paragraph so long text wraps inside the
    column instead of pushing the column width to 100% of the page.
    Plain strings get the body style; non-strings (None, int, float)
    get stringified first."""
    if text is None:
        text = "—"
    s = str(text)
    return Paragraph(s, styles["body_dim"] if dim else styles["body"])


def _build_report_pdf(
    sessions_with_projects,
    sections: dict,
    title: str,
    subtitle: str,
    theme: Optional[str] = None,
) -> bytes:
    """Build the full PDF and return its bytes. Shared by
    /report/generate (multi-session, config-driven) and
    /sessions/{id}/report (single-session, pre-scoped). The same
    section builders run in both cases — the title/subtitle is the
    only differentiator.

    `theme` is "light" or "dark". The web UI is dark by default,
    but generated PDFs default to LIGHT (print-friendly, easier to
    email, looks good on paper or in a print preview) — the user
    can pass `theme="dark"` if they want a dark PDF.

    Layout philosophy:
      - Cover block: title + subtitle (date range / scope).
      - One section per included key, in _REPORT_SECTION_KEYS order.
      - Each section gets a colored heading + a table or card list.
      - Sections that produce zero rows are skipped silently (no
        "0 rows" placeholder — a 0-row report is still a valid report
        and we don't want to surface a confusing empty table).
      - Total API $ / total subscription $ appear in the cover block
        as the "at a glance" headline so a reader can see the
        bottom-line without scrolling.
    """
    from io import BytesIO

    if theme is None:
        theme = _REPORT_DEFAULT_THEME
    if theme not in _REPORT_PALETTES:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown report theme: {theme!r}. Use 'light' or 'dark'.",
        )
    palette = _REPORT_PALETTES[theme]

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=title,
    )
    styles = _report_styles(palette)
    story = []

    # ── cover ──
    story.append(Paragraph(title, styles["title"]))
    story.append(Paragraph(subtitle, styles["subtitle"]))

    # Total $ rollups — same numbers the UI's "Total spend" tile
    # shows, computed from the same enriched sessions.
    total_api = 0.0
    total_sub = 0.0
    any_api = False
    any_sub = False
    total_prompts = 0
    for _, s in sessions_with_projects:
        c = s.get("cost")
        if c is not None:
            total_api += c
            any_api = True
        u = s.get("usage") or {}
        uc = u.get("total_cost")
        if uc is not None:
            total_sub += uc
            any_sub = True
        try:
            from claude_find_sesion_id import extract_user_prompts
            total_prompts += len(extract_user_prompts(Path(s["file"])))
        except (OSError, ValueError):
            pass
    summary_data = [
        [
            Paragraph(
                "<b>Total sessions</b><br/>" + str(len(sessions_with_projects)),
                styles["body"],
            ),
            Paragraph(
                "<b>Total prompts</b><br/>" + str(total_prompts),
                styles["body"],
            ),
            Paragraph(
                "<b>Total API $</b><br/>"
                + (f"${total_api:.4f}" if any_api else "—"),
                styles["body"],
            ),
            Paragraph(
                "<b>Total subscription $</b><br/>"
                + (f"${total_sub:.4f}" if any_sub else "—"),
                styles["body"],
            ),
        ]
    ]
    summary_table = Table(
        summary_data,
        colWidths=[(A4[0] - 36 * mm) / 4] * 4,
    )
    summary_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), palette["panel"]),
                ("BOX", (0, 0), (-1, -1), 0.5, palette["primary"]),
                ("LINEAFTER", (0, 0), (-2, -1), 0.25, palette["border"]),
                ("ALIGN", (0, 0), (-1, -1), "LEFT"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                # Tight padding so the summary box doesn't dominate
                # the page; for a short customer PDF the box
                # should be a compact "at a glance" strip, not a
                # full-width banner.
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(summary_table)
    # Small spacer (3mm) — just enough breathing room between the
    # summary box and the first section heading.
    story.append(Spacer(1, 3 * mm))

    # ── per-section content ──
    any_rendered = False
    for key in _REPORT_SECTION_KEYS:
        if not sections.get(key):
            continue
        section_def = _REPORT_SECTIONS[key]
        sec_title, headers, builder, kind = section_def
        story.append(Paragraph(sec_title, styles["section"]))
        data = builder(sessions_with_projects)
        if not data:
            story.append(
                Paragraph("No data for this section.", styles["body_dim"])
            )
            any_rendered = True
            # Minimal spacer between an empty section and the next.
            story.append(Spacer(1, 2 * mm))
            continue
        if kind == "table":
            # First row is the headers; subsequent rows are wrapped
            # Paragraphs so long text wraps within the column.
            table_rows = [headers]
            for r in data:
                table_rows.append(
                    [_wrap_table_cell(c, styles) for c in r]
                )
            # Auto-size columns: equal share minus a bit for the
            # leftmost (project) column which gets a touch more room.
            usable_w = A4[0] - 36 * mm
            n = len(headers)
            if n >= 4:
                widths = [usable_w * 0.22] + [
                    (usable_w * 0.78) / (n - 1)
                ] * (n - 1)
            else:
                widths = [usable_w / n] * n
            t = Table(table_rows, colWidths=widths, repeatRows=1)
            t.setStyle(_table_style(palette))
            story.append(t)
        elif kind == "prompts":
            # Each session is a sub-heading + a numbered list of
            # prompts. Long prompt text wraps inside the bullet item
            # because we render it as a Paragraph.
            for proj, sname, sid, prompts in data:
                story.append(
                    Paragraph(
                        f"<b>{sname}</b> "
                        f"<font color='{_palette_text_dim_hex(palette)}'>· {proj} · {sid[:8]}</font>",
                        styles["subsection"],
                    )
                )
                if not prompts:
                    story.append(Paragraph("No prompts.", styles["body_dim"]))
                    continue
                for i, prompt in enumerate(prompts, start=1):
                    # HTML-escape the prompt text so a stray '<' or
                    # '&' in a user's pasted prompt doesn't break
                    # reportlab's XML-ish paragraph parser.
                    safe = (
                        prompt.replace("&", "&amp;")
                        .replace("<", "&lt;")
                        .replace(">", "&gt;")
                    )
                    story.append(
                        Paragraph(f"<b>#{i}</b>  {safe}", styles["prompt"])
                    )
        elif kind == "context":
            for tup in data:
                proj, sname, sid = tup[0], tup[1], tup[2]
                story.append(
                    Paragraph(
                        f"<b>{sname}</b> "
                        f"<font color='{_palette_text_dim_hex(palette)}'>· {proj} · {sid[:8]}</font>",
                        styles["subsection"],
                    )
                )
                if tup[3] is None:
                    story.append(
                        Paragraph("No /context capture saved.", styles["body_dim"])
                    )
                    continue
                sidecar, captured_at, usage = tup[3], tup[4], tup[5]
                if usage:
                    pct = usage.get("percent") or "—"
                    used = usage.get("used") or "—"
                    total = usage.get("total") or "—"
                    story.append(
                        Paragraph(
                            f"<b>{pct}% used</b>  ({used} / {total} tokens)",
                            styles["body"],
                        )
                    )
                story.append(
                    Paragraph(
                        f"<font color='{_palette_text_dim_hex(palette)}'>{sidecar} · captured {captured_at}</font>",
                        styles["caption"],
                    )
                )
        any_rendered = True
        # 2mm spacer between sections — small enough to keep the
        # PDF compact, large enough to visually separate two
        # sections on the page.
        story.append(Spacer(1, 2 * mm))

    if not any_rendered:
        story.append(
            Paragraph(
                "No sections selected — enable at least one in the report "
                "config and try again.",
                styles["body_dim"],
            )
        )

    # ── footer / page numbers + page background ──
    def _on_page(canvas, doc_):
        canvas.saveState()
        # Paint the page background first so the table/text content
        # drawn on top of it stays visible. reportlab's
        # SimpleDocTemplate doesn't fill the page itself — the canvas
        # is transparent by default. We fill the full A4 sheet
        # (A4[0] × A4[1] points, 0,0 origin at bottom-left).
        canvas.setFillColor(palette["page_bg"])
        canvas.rect(
            0,
            0,
            A4[0],
            A4[1],
            stroke=0,
            fill=1,
        )
        # Footer text (timestamp + page number) — drawn on top of
        # the page background.
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(palette["text_dim"])
        canvas.drawString(
            18 * mm,
            10 * mm,
            f"aibaclaudeprompts · generated {_report_filename().replace('aibastion_report_', '').replace('.pdf', '')} (UTC)",
        )
        canvas.drawRightString(
            A4[0] - 18 * mm,
            10 * mm,
            f"Page {doc_.page}",
        )
        canvas.restoreState()

    doc.build(story, onFirstPage=_on_page, onLaterPages=_on_page)
    return buf.getvalue()


def _palette_text_dim_hex(palette: dict) -> str:
    """Return the text_dim color of a palette as a 6-digit hex string
    (no leading '#') so it can be inlined into reportlab's
    <font color='…'> markup. reportlab's color parser needs the hex
    form; we use `HexColor.hexval()` which returns the underlying
    hex string in lowercase. str(HexColor) returns reportlab's
    verbose `color(r,g,b,a)` form which the parser doesn't accept
    inside <font color=…>. The text_dim color is the only one
    that goes into inline <font> markup (the others are used as
    table style backgrounds which take color objects directly)."""
    return palette["text_dim"].hexval()


def _report_section_counts(sessions_with_projects, sections: dict) -> dict:
    """Per-section row counts for the preview payload. Skips empty
    sections so the user can tell at a glance which sections would
    actually contribute data. A count of 0 means no matching
    sessions or no sidecar files exist; a count of None means the
    user unchecked that section."""
    counts = {}
    for key in _REPORT_SECTION_KEYS:
        if not sections.get(key):
            counts[key] = None
            continue
        try:
            counts[key] = len(_REPORT_SECTIONS[key][2](sessions_with_projects))
        except Exception as exc:
            log.warning("Report section %s count failed: %s", key, exc)
            counts[key] = None
    return counts


def _report_subtitle(projects, from_ts, to_ts) -> str:
    """One-line subtitle for the report cover. Date range is rendered
    as a human span when known, 'all sessions' otherwise; project
    scope is the resolved list of display names, capped to 3 to keep
    the cover from getting absurdly wide on a 'every project' run."""
    from datetime import datetime, timezone

    project_names = [finder.project_display_name(p) for p in projects]
    if len(project_names) == 0:
        scope = "no projects"
    elif len(project_names) == 1:
        scope = project_names[0]
    elif len(project_names) <= 3:
        scope = ", ".join(project_names)
    else:
        scope = f"{len(project_names)} projects ({', '.join(project_names[:2])}, …)"

    if from_ts is None and to_ts is None:
        span = "all sessions"
    else:
        f = (
            datetime.fromtimestamp(from_ts, tz=timezone.utc).strftime("%Y-%m-%d")
            if from_ts
            else "—"
        )
        t = (
            datetime.fromtimestamp(to_ts, tz=timezone.utc).strftime("%Y-%m-%d")
            if to_ts
            else "—"
        )
        span = f"{f} → {t}"

    return f"{span} · {scope} · generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"


@app.post("/report/preview")
def report_preview(body: ReportConfigBody) -> dict:
    """Echo back the resolved config + a per-section row count + a
    total-spend preview so the user can sanity-check what the
    download will contain BEFORE hitting the download button. Cheap
    enough (it just runs the same collection + count helpers) that
    we don't gate it on a 'should we really recompute this' flag."""
    projects, sessions_with_projects, sections, from_ts, to_ts = _collect_report_sessions(
        body.projects, body.date_range, body.from_date, body.to_date, body.sections
    )
    total_api = 0.0
    total_sub = 0.0
    any_api = False
    any_sub = False
    for _, s in sessions_with_projects:
        c = s.get("cost")
        if c is not None:
            total_api += c
            any_api = True
        u = s.get("usage") or {}
        uc = u.get("total_cost")
        if uc is not None:
            total_sub += uc
            any_sub = True
    return {
        "config": {
            "projects": [finder.project_display_name(p) for p in projects],
            "date_range": body.date_range,
            "from_date": body.from_date,
            "to_date": body.to_date,
            "from_ts": from_ts,
            "to_ts": to_ts,
            "sections": sections,
        },
        "session_count": len(sessions_with_projects),
        "project_count": len(projects),
        "totals": {
            "api_cost": round(total_api, 6) if any_api else None,
            "subscription_cost": round(total_sub, 6) if any_sub else None,
        },
        "section_counts": _report_section_counts(sessions_with_projects, sections),
    }


@app.post("/report/generate")
def report_generate(body: ReportConfigBody) -> Response:
    """Build the configured report and stream it back as a downloadable
    PDF. Mirrors the existing /export/sessions.* route contract:
    Content-Disposition with the aibastion-report-<filename> prefix
    (CORS exposes the header so the browser sees the real name).
    PDF defaults to light theme (body.theme=None → backend default)."""
    projects, sessions_with_projects, sections, from_ts, to_ts = _collect_report_sessions(
        body.projects, body.date_range, body.from_date, body.to_date, body.sections
    )
    title = "Claude usage report"
    subtitle = _report_subtitle(projects, from_ts, to_ts)
    pdf_bytes = _build_report_pdf(
        sessions_with_projects, sections, title, subtitle, theme=body.theme
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{_report_filename()}"'},
    )


class SessionReportBody(BaseModel):
    sections: dict = {}
    # Same light/dark PDF theme as the multi-session report. The
    # single-session button on the Session Detail screen is a
    # one-click download, so the user doesn't get to pick a theme
    # in a modal — but the config schema is the same shape so a
    # future frontend could surface a theme toggle if needed.
    theme: Optional[str] = None


@app.post("/sessions/{session_id}/report")
def session_report(session_id: str, body: SessionReportBody) -> Response:
    """Single-session PDF report. The Sessions-screen row button and
    the Session-Detail header button both POST here. Scope is
    fixed to the current session (no project picker, no date range)
    because the use-case is "give me a PDF of this one session" —
    the user can switch to the Projects screen for a wider report.
    PDF defaults to light theme (body.theme=None → backend default)."""
    projects, sessions_with_projects, sections, _, _ = _collect_report_sessions_for_session(
        session_id, body.sections
    )
    project_display = finder.project_display_name(projects[0]) if projects else "—"
    session_name = (
        sessions_with_projects[0][1].get("session_name") or "<no session name>"
        if sessions_with_projects
        else "—"
    )
    title = f"Session report · {session_name}"
    # Build the subtitle directly rather than reusing
    # _report_subtitle (which would tack on its own "all sessions · …
    # · generated" tail and double up with our scope line).
    from datetime import datetime, timezone
    subtitle = (
        f"{project_display} · session {session_id[:8]} · "
        f"generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"
    )
    pdf_bytes = _build_report_pdf(
        sessions_with_projects, sections, title, subtitle, theme=body.theme
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{_report_filename()}"'},
    )


@app.get("/sessions/{session_id}")
def get_session(session_id: str) -> dict:
    return _session_by_id(session_id)


# ── prompts ────────────────────────────────────────────────────────────────

@app.get("/sessions/{session_id}/prompts")
def get_prompts(session_id: str) -> dict:
    session = _session_by_id(session_id)
    prompts = finder.extract_user_prompts(Path(session["file"]))
    saved = finder.list_saved_prompt_files(session)
    return {
        "session_id": session_id,
        "prompts": prompts,
        "saved_files": [_file_meta(p) for p in saved],
    }


@app.post("/sessions/{session_id}/prompts/save")
def save_prompts(session_id: str) -> dict:
    session = _session_by_id(session_id)
    try:
        out = finder.save_prompts_to_file(session)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save: {exc}") from exc
    return {"saved": _file_meta(out)}


# ── cost ───────────────────────────────────────────────────────────────────

@app.get("/sessions/{session_id}/cost")
def get_cost(session_id: str) -> dict:
    session = _session_by_id(session_id)
    saved = cost_mod.list_saved_cost_files(session)
    latest = combined_mod._find_latest_sidecar(Path(session["file"]), "cost")

    saved_files = []
    for p in saved:
        meta = _cost_file_meta(p)
        meta["total"] = combined_mod.parse_total_from_cost_file(p)
        meta["forced_reset"] = combined_mod.parse_segment_reset_from_cost_file(p)
        saved_files.append(meta)
    saved_files, total = _enrich_with_cumulative(saved_files)

    staleness = _compute_cost_staleness(Path(session["file"]), latest)

    return {
        "session_id": session_id,
        "latest": _cost_file_meta(latest) if latest else None,
        "total": total,
        "saved_files": saved_files,
        **staleness,
    }


@app.post("/sessions/{session_id}/cost/save")
def save_cost(session_id: str, body: PasteBody) -> dict:
    session = _session_by_id(session_id)
    text = _repair_mojibake(body.text or "")
    if not text.strip():
        raise HTTPException(status_code=400, detail="Empty paste")
    parsed = cost_mod.parse_total_cost(text)
    try:
        out = cost_mod.save_cost_to_file(
            session,
            text,
            parsed,
            segment_reset=body.segment_reset,
            saved_via=body.saved_via,
            recorded_process_start=body.recorded_process_start,
        )
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save: {exc}") from exc
    return {
        "saved": _cost_file_meta(out),
        "parsed_total": float(parsed.replace(",", "")) if parsed else None,
    }


# ── context ────────────────────────────────────────────────────────────────

@app.get("/sessions/{session_id}/context")
def get_context(session_id: str) -> dict:
    session = _session_by_id(session_id)
    saved = ctx_mod.list_saved_context_files(session)
    latest = combined_mod._find_latest_sidecar(Path(session["file"]), "context")
    usage = None
    if latest is not None:
        usage = combined_mod.parse_usage_from_context_file(latest)
    return {
        "session_id": session_id,
        "latest": _file_meta(latest) if latest else None,
        "usage": usage,
        "saved_files": [_file_meta(p) for p in saved],
    }


@app.post("/sessions/{session_id}/context/save")
def save_context(session_id: str, body: PasteBody) -> dict:
    session = _session_by_id(session_id)
    text = _repair_mojibake(body.text or "")
    if not text.strip():
        raise HTTPException(status_code=400, detail="Empty paste")
    usage = ctx_mod.parse_token_usage(text)
    try:
        out = ctx_mod.save_context_to_file(session, text, usage)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save: {exc}") from exc
    return {"saved": _file_meta(out), "parsed_usage": usage}


# ── usage (subscription /usage) ──────────────────────────────────────────────
# The notional "Total cost" line accrues exactly like /cost's (cumulative
# within a continuous session), so it goes through the same
# _enrich_with_cumulative delta/reset accounting — see
# _cumulative_usage_cost_for_session. Quota (session/week %) stays
# point-in-time — the latest capture wins, no cumulative logic for that part.

@app.get("/sessions/{session_id}/usage")
def get_usage(session_id: str) -> dict:
    session = _session_by_id(session_id)
    saved = usage_mod.list_saved_usage_files(session)
    latest = combined_mod._find_latest_sidecar(Path(session["file"]), "usage")
    latest_usage = None
    if latest is not None:
        latest_usage = combined_mod.parse_usage_from_usage_file(latest)

    saved_files = []
    for p in saved:
        meta = _sidecar_file_meta(p)
        meta["total"] = combined_mod.parse_total_from_cost_file(p)
        meta["forced_reset"] = combined_mod.parse_segment_reset_from_cost_file(p)
        saved_files.append(meta)
    saved_files, total = _enrich_with_cumulative(saved_files)

    return {
        "session_id": session_id,
        "latest": _sidecar_file_meta(latest) if latest else None,
        "latest_usage": latest_usage,
        "live_quota": _statusline_live_quota_for_session(session_id),
        "total": total,
        "saved_files": saved_files,
    }


@app.post("/sessions/{session_id}/usage/save")
def save_usage(session_id: str, body: PasteBody) -> dict:
    session = _session_by_id(session_id)
    text = _repair_mojibake(body.text or "")
    if not text.strip():
        raise HTTPException(status_code=400, detail="Empty paste")
    parsed = usage_mod.parse_usage(text)
    try:
        out = usage_mod.save_usage_to_file(
            session, text, parsed, segment_reset=body.segment_reset
        )
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save: {exc}") from exc
    return {"saved": _sidecar_file_meta(out), "parsed": parsed}


@app.get("/usage/latest")
def latest_usage() -> dict:
    """Newest ``_usage_`` sidecar across every project. The weekly quota is
    account-wide (not per project/session), so the freshest capture anywhere
    is the best estimate for an account-level 'this week' banner."""
    newest_path: Optional[Path] = None
    newest_ts = -1.0
    root = finder.CLAUDE_PROJECTS_DIR
    if root.exists():
        for f in root.glob("*/*_usage_*.txt"):
            if not re.search(r"_usage_\d{8}_\d{6}\.txt$", f.name):
                continue
            ts = _cost_saved_at(f)
            if ts > newest_ts:
                newest_ts = ts
                newest_path = f
    if newest_path is None:
        return {"latest": None, "usage": None}
    return {
        "latest": _sidecar_file_meta(newest_path),
        "usage": combined_mod.parse_usage_from_usage_file(newest_path),
    }


# ── status (/status metadata) ────────────────────────────────────────────────

@app.get("/sessions/{session_id}/status")
def get_status(session_id: str) -> dict:
    session = _session_by_id(session_id)
    saved = status_mod.list_saved_status_files(session)
    latest = combined_mod._find_latest_sidecar(Path(session["file"]), "status")
    latest_status = None
    if latest is not None:
        latest_status = combined_mod.parse_status_from_status_file(latest)
    return {
        "session_id": session_id,
        "latest": _sidecar_file_meta(latest) if latest else None,
        "latest_status": latest_status,
        "saved_files": [_sidecar_file_meta(p) for p in saved],
    }


@app.post("/sessions/{session_id}/status/save")
def save_status(session_id: str, body: PasteBody) -> dict:
    session = _session_by_id(session_id)
    text = _repair_mojibake(body.text or "")
    if not text.strip():
        raise HTTPException(status_code=400, detail="Empty paste")
    parsed = status_mod.parse_status(text)
    try:
        out = status_mod.save_status_to_file(session, text, parsed)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save: {exc}") from exc
    return {"saved": _sidecar_file_meta(out), "parsed": parsed}


# ── combined ───────────────────────────────────────────────────────────────

@app.get("/sessions/{session_id}/combined")
def get_combined(session_id: str) -> dict:
    session = _session_by_id(session_id)
    session_file = Path(session["file"])
    prompts = finder.extract_user_prompts(session_file)

    cost_file = combined_mod._find_latest_sidecar(session_file, "cost")
    if cost_file is None:
        total = 0.0
        cost_source = None
    else:
        cum = _cumulative_cost_for_session(session)
        total = cum if cum is not None else 0.0
        cost_source = str(cost_file)

    context_file = combined_mod._find_latest_sidecar(session_file, "context")
    if context_file is None:
        context_usage = None
        context_source = None
    else:
        context_usage = combined_mod.parse_usage_from_context_file(context_file)
        context_source = str(context_file)

    return {
        "session_id": session_id,
        "session_name": session["session_name"],
        "prompts": prompts,
        "total": round(total, 6),
        "cost_source": cost_source,
        "context": context_usage,
        "context_source": context_source,
    }


# ── raw file fetch (so the UI can show the saved sidecar contents) ────────

@app.get("/files/read")
def read_file(path: str) -> dict:
    """Read a saved sidecar file. Restricted to ~/.claude/projects/ to avoid
    turning this into an arbitrary file-read endpoint."""
    p = Path(path).resolve()
    root = finder.CLAUDE_PROJECTS_DIR.resolve()
    try:
        p.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Path outside Claude projects dir") from exc
    if not p.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return {"path": str(p), "content": p.read_text(encoding="utf-8", errors="ignore")}


# ---------------------------------------------------------------------------
# MCP server (local usage tools)
# ---------------------------------------------------------------------------
# Mounted in-process onto this same app so the tools below call the
# existing route functions directly -- no HTTP hop, no duplicated logic.
# mcp_server itself (and its lifespan wiring) is created near the top of
# this file, before `app = FastAPI(...)`; see the comment there.
#
# Naming convention (deliberate, don't erode it as tools are added):
# "cost" tools are about $ spend (check_saved_cost, check_checkpoint_cost,
# check_total_cost, save_cost); "usage" tools are about subscription plan quota %
# (check_subscription_usage, and the existing get_usage/save_usage
# *routes* above). Earlier this was one tool named "check_usage" that
# actually returned $ cost -- colliding with this repo's other, unrelated
# "usage" concept was part of what made it confusing. Every tool function
# is still prefixed `_mcp_` to avoid colliding with the existing route
# functions of the same/similar name (list_projects, list_sessions,
# get_context, get_usage, save_cost) that these tools call directly; the
# *exposed* MCP tool name is set via `name=` on the decorator.


def _mcp_tool_logger(name: str):
    """Shared entry/outcome/exception logging for every MCP tool below,
    so adding a new tool doesn't mean re-deriving this by hand. Applied
    as the inner decorator (@mcp_server.tool(...) outermost) --
    functools.wraps preserves the wrapped function's signature via
    __wrapped__, which is what FastMCP's tool() inspects to build each
    tool's JSON schema; verified via tools/list that schemas still show
    real parameters, not *args/**kwargs."""

    def decorator(fn):
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            log.info("MCP tool %s called: %s", name, kwargs)
            try:
                result = fn(*args, **kwargs)
            except Exception:
                log.exception("MCP tool %s failed", name)
                raise
            log.info("MCP tool %s completed", name)
            return result

        return wrapper

    return decorator


@mcp_server.tool(name="check_saved_cost")
@_mcp_tool_logger("check_saved_cost")
def _mcp_check_saved_cost(project: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    """$ cost from saved /cost pastes for ONE Claude Code session -- the
    "current cost" tool. For the sum across every session in a project
    ("total cost"), use check_total_cost instead.

    consolidated_cost: segment-summed total across every saved /cost
    (API-mode) sidecar. subscription_cost: the same accounting over saved
    subscription-mode /usage sidecars (notional $ -- a subscriber isn't
    billed it). combined_cost: their sum, the "spend" figure the web UI
    shows regardless of tracking mode. In current Claude Code /cost is an
    alias of /usage, so which one a paste was saved as only reflects the
    tracking mode it was saved under. Reflects the last time
    /cost was manually pasted (via this MCP server's save_cost tool or the
    UI) -- NOT live spend. See check_checkpoint_cost for Claude Code's own
    automatic checkpoint instead. If cost_stale is true here AND
    check_checkpoint_cost's recorded_checkpoint is null, there is NO reliable
    automatic source for the current total -- do not fabricate one by
    reusing this stale figure; ask the user to run /cost and paste the
    output, or for their observed statusline value.

    project: directory name as returned by the `projects` list (e.g.
    "-home-robert-aish-proj-aibaclaudeprompts"), narrows the "most recent
    session" default to that project. session_id: exact session to check.
    If both are omitted, resolves to the most recently modified session
    across every project on this machine.

    If you already resolved a session_id earlier in this conversation
    (e.g. from an earlier check_saved_cost, check_checkpoint_cost, or
    list_sessions call), pass it explicitly on later calls instead of
    omitting it again -- omission re-resolves "current" from scratch by
    file recency every time, and a *different* session being actively
    touched in the meantime can silently change what "current" resolves
    to. If two sessions were modified within
    ~_AMBIGUOUS_SESSION_WINDOW_SECONDS of each other, this now raises
    (400) instead of guessing -- see _resolve_target_session.
    """
    session = _resolve_target_session(project, session_id)
    cost = get_cost(session["session_id"])
    usage_cost = _cumulative_usage_cost_for_session(session)
    combined = (
        None
        if cost["total"] is None and usage_cost is None
        else round((cost["total"] or 0.0) + (usage_cost or 0.0), 6)
    )
    return {
        "session_id": session["session_id"],
        "session_name": session["session_name"],
        "consolidated_cost": cost["total"],
        "subscription_cost": usage_cost,
        "combined_cost": combined,
        "latest_capture": cost["latest"],
        "cost_stale": cost["cost_stale"],
    }


@mcp_server.tool(name="check_checkpoint_cost")
@_mcp_tool_logger("check_checkpoint_cost")
def _mcp_check_checkpoint_cost(project: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    """Claude Code's own automatic $ cost for ONE session -- the
    "current cost" tool, and the BEST answer to "what's my current cost"
    when live_cost is present. For the sum across every session in a
    project ("total cost"), use check_total_cost instead.

    Two independent automatic sources, most-live-first:

    - live_cost / live_cost_updated_at: the cost this machine's statusline
      hook script last saw, read from ~/.claude/statusline-cost/<session_id>.json
      -- see STATUSLINE_NOTES.md and _statusline_live_cost_for_session.
      Claude Code re-renders the statusline (and thus updates this) after
      EVERY assistant message, so this is as close to Claude Code's true
      live in-process counter as anything can get from disk. null means
      the statusline hasn't fired for this session yet, or this machine's
      statusline-command.sh doesn't write this file (a fresh setup that
      hasn't had the STATUSLINE_NOTES.md write-out added, or no statusLine
      configured at all).
    - recorded_checkpoint: the last checkpoint Claude Code itself wrote to
      ~/.claude.json (the same source scripts/my_usage.py falls back to)
      -- automatic, no paste needed, but only written on session end/
      backgrounding, so it commonly LAGS live_cost for a still-running
      session. null is a SAFE, correct answer here (no matching checkpoint
      for this exact session_id yet, possibly because a different
      concurrent Claude Code process in the same project checkpointed more
      recently).

    Prefer live_cost when present; fall back to recorded_checkpoint; never
    substitute check_saved_cost's stale total for either when both are
    null -- see check_saved_cost for the sidecar-paste-based figure
    instead.

    project/session_id resolve the target the same way check_saved_cost
    does -- defaults to the most recently modified session if both are
    omitted.
    """
    session = _resolve_target_session(project, session_id)
    live = _statusline_live_cost_for_session(session["session_id"])
    return {
        "session_id": session["session_id"],
        "session_name": session["session_name"],
        "live_cost": live["cost_usd"] if live else None,
        "live_cost_updated_at": live["updated_at"] if live else None,
        "recorded_checkpoint": _claude_json_last_cost_for_session(session["session_id"]),
    }


@mcp_server.tool(name="check_total_cost")
@_mcp_tool_logger("check_total_cost")
def _mcp_check_total_cost(project: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    """Total $ cost across EVERY session in one project -- the "total
    cost" tool, as opposed to check_saved_cost/check_checkpoint_cost's
    single "current cost" session. Same segment-summed accounting as
    those tools (see _enrich_with_cumulative), just added up across every
    session in the project instead of reported for one. Equivalent to
    looking up one entry in list_projects's output, but resolved for you
    instead of requiring every project to be listed and filtered.

    Project resolution, in order: project (exact directory name, as
    returned by the `projects` list) if given; else the project owning
    session_id if given; else the project of the most recently modified
    session on this machine (same "current" resolution
    _resolve_target_session uses for the other cost tools, including its
    ambiguous-recency guard -- raises 400 instead of guessing if two
    sessions were modified within ~_AMBIGUOUS_SESSION_WINDOW_SECONDS of
    each other) -- so calling this with no arguments answers "what's my
    total cost in the project I'm currently working in."
    """
    if project:
        target_project = _project_by_name(project)
    elif session_id:
        target_project = Path(_session_by_id(session_id)["file"]).parent
    else:
        session = _resolve_target_session(None, None)
        target_project = Path(session["file"]).parent
    return _project_cost_rollup(target_project)


@mcp_server.tool(name="save_cost")
@_mcp_tool_logger("save_cost")
def _mcp_save_cost(
    cost_text: str,
    project: Optional[str] = None,
    session_id: Optional[str] = None,
    segment_reset: bool = False,
    allow_duplicate_total: bool = False,
) -> dict:
    """Save a pasted Claude Code /cost output as a sidecar for a session.

    cost_text is the raw text pasted from running /cost in a live Claude
    Code session -- cost is never computed from token counts here, only
    from this paste. NEVER call this with a fabricated or carried-over
    cost_text (e.g. reusing an old saved total because no fresh reading is
    available) -- only the raw output of an /cost command just run, or a
    value the user has explicitly confirmed as their current total. If
    neither check_saved_cost nor check_checkpoint_cost has a trustworthy figure,
    say so and ask the user for one; do not guess.

    segment_reset marks this capture as a fresh session segment when a
    resume hid a reset behind an ascending cost (see save_cost /
    _enrich_with_cumulative for why that matters); if left False, this
    tool still auto-forces it when the current ~/.claude.json checkpoint
    proves a different Claude Code process has written the checkpoint
    since the last MCP save (see _mcp_detect_process_restart) -- a
    strictly additive safety net, it never *clears* a caller-supplied
    True.

    Raises if the parsed total exactly matches the latest existing
    capture's total and segment_reset wasn't set (see
    _mcp_detect_duplicate_total) -- a strong signal of exactly the
    fabricated-reuse mistake this docstring warns against. Pass
    allow_duplicate_total=true only if spend genuinely hasn't changed.

    project/session_id resolve the target the same way check_saved_cost
    does -- defaults to the most recently modified session if both are
    omitted. This is the one tool here that writes a permanent file, so
    getting the session right matters most here: if you already have a
    session_id from earlier in this conversation, pass it explicitly
    rather than omitting it -- a misattributed save creates a permanent
    sidecar under the wrong session's name/id, which isn't a wrong answer
    you can just re-ask, it's a wrong file on disk (see CLAUDE.md's
    "ambiguous-recency guard" entry for the incident this protects
    against). If multiple sessions were modified within
    ~_AMBIGUOUS_SESSION_WINDOW_SECONDS of each other, this now raises
    (400) instead of guessing.
    """
    session = _resolve_target_session(project, session_id)
    checkpoint = _claude_json_last_cost_for_session(session["session_id"])
    if not segment_reset and _mcp_detect_process_restart(session, checkpoint):
        log.info(
            "save_cost: detected a Claude Code process restart since the last "
            "MCP save for session %s, forcing segment_reset",
            session["session_id"],
        )
        segment_reset = True

    parsed_str = cost_mod.parse_total_cost(cost_text)
    parsed_total = float(parsed_str.replace(",", "")) if parsed_str else None
    if (
        not segment_reset
        and not allow_duplicate_total
        and _mcp_detect_duplicate_total(session, parsed_total)
    ):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Refusing to save: ${parsed_total:.2f} exactly matches the "
                "latest existing capture's total -- this looks like a stale/"
                "carried-over figure, not a fresh /cost reading. Only call "
                "save_cost with the raw output of an /cost command just run, "
                "or a value the user has explicitly confirmed as current. "
                "Pass allow_duplicate_total=true if spend genuinely hasn't "
                "changed."
            ),
        )

    return save_cost(
        session["session_id"],
        PasteBody(
            text=cost_text,
            segment_reset=segment_reset,
            saved_via="mcp",
            recorded_process_start=checkpoint.get("last_start_time") if checkpoint else None,
        ),
    )


def _usage_text_from_live_statusline(session_id: str) -> Optional[str]:
    """Synthesize a minimal subscriber /usage paste from the statusline's
    live cost + rate_limits (see _statusline_live_quota_for_session), in
    the exact shape usage_mod.parse_usage reads back. None unless the
    statusline has delivered rate_limits for this session -- i.e. only
    for subscribers with the current statusline script."""
    live = _statusline_live_cost_for_session(session_id)
    quota = _statusline_live_quota_for_session(session_id)
    if not quota or not (quota["five_hour"] or quota["seven_day"]):
        return None
    lines = ["(auto-saved from the Claude Code statusline, not a /usage paste)"]
    if live and live.get("cost_usd") is not None:
        lines.append(f"Total cost: ${float(live['cost_usd']):.4f}")
    for label, w in (
        ("Current session", quota["five_hour"]),
        ("Current week (all models)", quota["seven_day"]),
    ):
        if w and w.get("used_percentage") is not None:
            lines += [
                label,
                f"  {float(w['used_percentage']):g}% used",
                f"Resets {w.get('resets_at') or '<unknown>'}",
            ]
    return "\n".join(lines) + "\n"


@mcp_server.tool(name="save_subscription_usage")
@_mcp_tool_logger("save_subscription_usage")
def _mcp_save_subscription_usage(
    usage_text: str = "",
    project: Optional[str] = None,
    session_id: Optional[str] = None,
    segment_reset: bool = False,
    allow_duplicate_total: bool = False,
) -> dict:
    """Save a subscription-mode /usage capture for ONE session -- the
    Subscription-side counterpart of save_cost (same as the web UI's
    Spend tab in Subscription tracking mode). Writes a _usage_ sidecar:
    notional $ (counted in check_saved_cost's subscription_cost) plus the
    5-hour/7-day quota % (read by check_subscription_usage).

    usage_text: raw output of /usage (alias /cost) just run in a
    subscriber's Claude Code session. If empty, the capture is
    synthesized from the statusline's live cost + rate_limits instead
    (needs a subscription and the current statusline script); raises 400
    if there's no live quota yet -- then ask the user to run /usage and
    paste it. NEVER pass fabricated or carried-over text.

    segment_reset / allow_duplicate_total behave as in save_cost: the
    first marks a fresh segment (resumed session); the second overrides
    the refusal to save a total identical to the latest /usage capture's.
    No process-restart auto-detection here (that relies on the cost
    sidecar's Process Start header).

    project/session_id resolve the target the same way check_saved_cost
    does; reuse a session_id you already resolved in this conversation.
    """
    session = _resolve_target_session(project, session_id)
    source = "paste"
    text = _repair_mojibake(usage_text or "")
    if not text.strip():
        text = _usage_text_from_live_statusline(session["session_id"]) or ""
        source = "live_statusline"
        if not text:
            raise HTTPException(
                status_code=400,
                detail=(
                    "No usage_text given and no live subscription quota from the "
                    "statusline for this session (API billing, no statusline "
                    "rate_limits yet, or an old statusline script). Run /usage "
                    "and pass its output as usage_text."
                ),
            )

    parsed = usage_mod.parse_usage(text)
    if parsed is None:
        raise HTTPException(
            status_code=400,
            detail="Doesn't look like /usage output -- no cost line or quota section found.",
        )
    total_str = parsed.get("total_cost")
    total = float(total_str.replace(",", "")) if total_str else None
    if (
        not segment_reset
        and not allow_duplicate_total
        and _mcp_detect_duplicate_total(session, total, kind="usage")
    ):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Refusing to save: ${total} exactly matches the latest /usage "
                "capture's total -- looks stale/carried-over. Pass "
                "allow_duplicate_total=true only if spend genuinely hasn't changed."
            ),
        )

    result = save_usage(
        session["session_id"], PasteBody(text=text, segment_reset=segment_reset)
    )
    return {
        "session_id": session["session_id"],
        "session_name": session["session_name"],
        "source": source,
        **result,
    }


@mcp_server.tool(name="list_projects")
@_mcp_tool_logger("list_projects")
def _mcp_list_projects() -> list[dict]:
    """All Claude Code projects on this machine, with session_count and
    cumulative $ cost -- same payload as GET /projects. Use the returned
    "name" as the project argument to the other tools. For just the one
    project "current" resolves to, check_total_cost returns the same
    per-project figure without needing to list and filter every project."""
    return list_projects()


@mcp_server.tool(name="list_sessions")
@_mcp_tool_logger("list_sessions")
def _mcp_list_sessions(project: Optional[str] = None) -> list[dict]:
    """Sessions for one project, or a cross-project listing.

    project given: full detail (cost, staleness, usage) for that project
    -- same as GET /projects/{name}/sessions. project omitted: a
    lightweight cross-project listing (session_id/name/project/mtime
    only) of the 50 most recently modified sessions on this machine, for
    discovering a session_id without already knowing which project it's
    in.
    """
    if project:
        return list_sessions(project)
    projects = finder.get_projects()
    out = []
    for p in projects:
        for s in finder.get_sessions(p):
            out.append(
                {
                    "project": p.name,
                    "session_id": s["session_id"],
                    "session_name": s["session_name"],
                    "mtime": Path(s["file"]).stat().st_mtime,
                }
            )
    out.sort(key=lambda s: s["mtime"], reverse=True)
    if len(out) > 50:
        log.info("list_sessions: truncating %d sessions to 50", len(out))
    return out[:50]


@mcp_server.tool(name="check_context")
@_mcp_tool_logger("check_context")
def _mcp_check_context(project: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    """Context-window token usage % for a session, from saved /context
    pastes -- same payload as GET /sessions/{id}/context. project/
    session_id resolve the target the same way check_saved_cost does."""
    session = _resolve_target_session(project, session_id)
    return get_context(session["session_id"])


@mcp_server.tool(name="check_subscription_usage")
@_mcp_tool_logger("check_subscription_usage")
def _mcp_check_subscription_usage(project: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    """Subscription plan quota % (5-hour session / 7-day week) -- the
    actual "usage" concept in this repo, distinct from $ cost (use the
    check_*_cost tools for $, including subscribers' notional $).

    Two sources, most-live-first:
    - live_quota: automatic, from Claude Code's statusline rate_limits
      (five_hour / seven_day used_percentage + resets_at), written by the
      statusline script after every assistant message. Only present for
      Pro/Max/Ultra subscribers whose statusline script has the
      rate_limits write-out -- see STATUSLINE_NOTES.md. Prefer it.
    - latest_usage: point-in-time quota from the latest saved /usage paste
      (plus the rest of GET /sessions/{id}/usage's payload).

    If both are null, say so and suggest running /usage and saving it, or
    installing the current statusline script. project/session_id resolve
    the target the same way check_saved_cost does."""
    session = _resolve_target_session(project, session_id)
    return get_usage(session["session_id"])


@mcp_server.tool(name="export_sessions_xlsx")
@_mcp_tool_logger("export_sessions_xlsx")
def _mcp_export_sessions_xlsx(output_path: Optional[str] = None) -> dict:
    """Write every session across every project to a local .xlsx file --
    same rows/columns as GET /export/sessions.xlsx (Project, Session Name,
    Session ID, Cost, Cost Stale, Modified, Usage Cost, Usage Session %,
    Usage Week %), saved straight to disk instead of downloaded through a
    browser -- see _resolve_export_path for why that's the right MCP
    equivalent here.

    output_path: an exact file path, or a directory to drop a timestamped
    file into. Omitted: ~/Downloads if it exists, else the home
    directory. Returns the path actually written and the row count.
    """
    rows = _export_session_rows()
    path = _resolve_export_path(output_path, "xlsx")
    _build_sessions_workbook(rows).save(path)
    return {"path": str(path), "row_count": len(rows)}


@mcp_server.tool(name="export_sessions_csv")
@_mcp_tool_logger("export_sessions_csv")
def _mcp_export_sessions_csv(output_path: Optional[str] = None) -> dict:
    """Same rows as export_sessions_xlsx, written as .csv instead -- same
    output_path semantics and return shape."""
    rows = _export_session_rows()
    path = _resolve_export_path(output_path, "csv")
    with open(path, "w", newline="", encoding="utf-8") as f:
        _write_sessions_csv(f, rows)
    return {"path": str(path), "row_count": len(rows)}


# Mirror of ReportConfigBody for the MCP tool — the JSON shape the
# tool accepts has to match the REST endpoint's body so an agent
# can call both interchangeably.
def _mcp_report_payload_from_args(
    projects: Optional[list[str]],
    date_range: Optional[str],
    from_date: Optional[str],
    to_date: Optional[str],
    sections: Optional[dict],
) -> dict:
    return {
        "projects": list(projects) if projects else [],
        "date_range": date_range or "all",
        "from_date": from_date,
        "to_date": to_date,
        "sections": dict(sections) if sections else {},
    }


@mcp_server.tool(name="generate_report")
@_mcp_tool_logger("generate_report")
def _mcp_generate_report(
    projects: Optional[list[str]] = None,
    date_range: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    sections: Optional[dict] = None,
    theme: Optional[str] = None,
    output_path: Optional[str] = None,
) -> dict:
    """Build a configurable PDF report (the same one the web UI's
    "Generate report" button generates) and write it to a local file.
    Use this when a customer asks for a comprehensive export of their
    Claude usage — session names and IDs, API and subscription cost,
    the per-capture cost history, the full prompt list, and the
    latest /context window usage — across one or more projects,
    optionally narrowed to a date range.

    All arguments are optional:
      - projects: list of project display names (e.g.
        ["-home-robert-aish-proj-aibafe"]). Omit or pass [] to include
        every project on this machine.
      - date_range: "all" (default), "7d", "30d", or "custom". For
        "custom" you must also pass from_date + to_date as YYYY-MM-DD.
      - sections: dict of section_key -> bool. The known keys are
        session_overview, api_costs, subscription_costs,
        subscription_usage, cost_history, prompts, context. Omit (or
        pass {}) to include every section.
      - theme: "light" (default) or "dark". The PDF is light by
        default; pass "dark" if the caller wants a dark PDF.
      - output_path: directory drops a timestamped PDF into it, file
        path uses it verbatim, omitted = ~/Downloads/aibastion_report_<UTC>.pdf.

    Returns the path actually written, the session count, and a
    per-section row-count summary so the calling agent can confirm
    what was generated without re-reading the file.
    """
    payload = _mcp_report_payload_from_args(
        projects, date_range, from_date, to_date, sections
    )
    payload["theme"] = theme
    body = ReportConfigBody(**payload)
    projects_out, sessions_with_projects, sections_resolved, from_ts, to_ts = (
        _collect_report_sessions(
            body.projects, body.date_range, body.from_date, body.to_date, body.sections
        )
    )
    title = "Claude usage report"
    subtitle = _report_subtitle(projects_out, from_ts, to_ts)
    pdf_bytes = _build_report_pdf(
        sessions_with_projects, sections_resolved, title, subtitle, theme=body.theme
    )
    path = _resolve_report_path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        f.write(pdf_bytes)
    section_counts = _report_section_counts(sessions_with_projects, sections_resolved)
    total_rows = sum((c or 0) for c in section_counts.values())
    return {
        "path": str(path),
        "session_count": len(sessions_with_projects),
        "total_rows": total_rows,
        "section_counts": section_counts,
    }


def _resolve_report_path(output_path: Optional[str]) -> Path:
    """Same semantics as _resolve_export_path: exact file path, or a
    directory for a timestamped file. Omitted: ~/Downloads if it
    exists, else $HOME. Always .pdf — the report is PDF-only."""
    if output_path:
        path = Path(output_path).expanduser()
        return path / _report_filename() if path.is_dir() else path
    downloads = Path.home() / "Downloads"
    base = downloads if downloads.is_dir() else Path.home()
    return base / _report_filename()


app.mount("/mcp", mcp_server.streamable_http_app())


# ---------------------------------------------------------------------------
# static frontend (Docker / production)
# ---------------------------------------------------------------------------
# In dev the frontend runs separately on :8081. In the Docker image we copy
# the built Expo web bundle into AIBACLAUDEPROMPTS_FRONTEND_DIST and serve
# it from the same origin so there's only one port to expose. Mounted last
# so the API routes above still match first; this is the fall-through.
_FRONTEND_DIST = os.environ.get("AIBACLAUDEPROMPTS_FRONTEND_DIST")
if _FRONTEND_DIST and Path(_FRONTEND_DIST).is_dir():
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=_FRONTEND_DIST, html=True), name="frontend")
    log.info("Mounted frontend bundle at / from %s", _FRONTEND_DIST)
