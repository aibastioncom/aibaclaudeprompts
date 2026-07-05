"""FastAPI backend for the aibaclaudeprompts UI.

Wraps the four CLI/TUI scripts in the in-project ``utils/`` directory so the
React Native Web frontend can:
  - browse Claude projects + sessions
  - save / list prompt sidecar files
  - save / list /cost and /context sidecar files
  - read the combined view (prompts + latest cost + latest context)
"""

from __future__ import annotations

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
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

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


APP_VERSION = os.environ.get("VERSION", "0.7.0")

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


app = FastAPI(title="aibaclaudeprompts backend", version=APP_VERSION)

# Expo web dev server runs on :8081 by default; allow anything in dev.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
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
    stale-detection comparison point."""
    meta = _file_meta(p)
    meta["mtime"] = _cost_saved_at(p)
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
    after_ts (epoch seconds). System-injected user blocks (content starting
    with '<') are excluded, matching finder.extract_user_prompts."""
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
                text = finder.extract_text(obj.get("message", {}).get("content", ""))
                if text and not text.lstrip().startswith("<"):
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
    clears the warning banner without waiting for a sessions reload."""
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


class SettingsBody(BaseModel):
    tracking_mode: str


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


@app.get("/projects")
def list_projects() -> list[dict]:
    out = []
    for p in finder.get_projects():
        sessions = finder.get_sessions(p)
        total = 0.0
        any_cost = False
        usage_total = 0.0
        any_usage = False
        for s in sessions:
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
        out.append(
            {
                "name": p.name,
                "display": finder.project_display_name(p),
                "path": str(p),
                "session_count": len(sessions),
                "cost": round(total, 6) if any_cost else None,
                "usage_cost": round(usage_total, 6) if any_usage else None,
            }
        )
    return out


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


@app.get("/projects/{project_name}/sessions")
def list_sessions(project_name: str) -> list[dict]:
    project = _project_by_name(project_name)
    sessions = finder.get_sessions(project)
    for s in sessions:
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
    return sessions


@app.get("/projects/{project_name}/stats")
def project_stats(project_name: str) -> dict:
    # On-demand analytics over the project's .jsonl transcripts (agent
    # usage + broad activity). Scanned only when this endpoint is hit so
    # the /projects list stays fast — see claude_project_stats.
    project = _project_by_name(project_name)
    return stats_mod.compute_project_stats(project)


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
            session, text, parsed, segment_reset=body.segment_reset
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
