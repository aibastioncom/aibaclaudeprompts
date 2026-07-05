#!/usr/bin/env python3

import argparse
import curses
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from claude_find_sesion_id import (
    CLAUDE_PROJECTS_DIR,
    draw_menu,
    get_projects,
    get_sessions,
    project_display_name,
    sanitize_filename,
    show_message,
)
# Reuse the cost-line parser instead of re-implementing it — the /usage
# output carries the same "Total cost: $X" line as /cost.
from claude_save_prompt_costs import parse_total_cost


# The subscription signals that /cost never reported. Each quota block in
# /usage looks like:
#     Current session
#                          0% used
#     Resets 5:39pm (Europe/Warsaw)
# Non-greedy spans keep the "session" match from bleeding into "week"
# (session always precedes week in the output).
SESSION_QUOTA_RE = re.compile(
    r"Current session[\s\S]*?([\d.]+)\s*%\s*used[\s\S]*?Resets\s+([^\n]+)",
    re.IGNORECASE,
)
WEEK_QUOTA_RE = re.compile(
    r"Current week[\s\S]*?([\d.]+)\s*%\s*used[\s\S]*?Resets\s+([^\n]+)",
    re.IGNORECASE,
)

# One line per model under "Usage by model". The trailing ``($0.0006)`` can
# wrap onto the next line in a narrow terminal, so the cost group is optional
# and its leading ``\s*`` is allowed to span the newline.
MODEL_RE = re.compile(
    r"^[ \t]*([\w.\-]+):[ \t]*"
    r"([\d.]+\s*[kKmM]?)\s*input,\s*"
    r"([\d.]+\s*[kKmM]?)\s*output,\s*"
    r"([\d.]+\s*[kKmM]?)\s*cache read,\s*"
    r"([\d.]+\s*[kKmM]?)\s*cache write"
    r"(?:\s*\(\$([\d.,]+)\))?",
    re.IGNORECASE | re.MULTILINE,
)

DUR_API_RE = re.compile(r"Total duration \(API\):\s*(.+)", re.IGNORECASE)
DUR_WALL_RE = re.compile(r"Total duration \(wall\):\s*(.+)", re.IGNORECASE)
CODE_CHANGES_RE = re.compile(
    r"Total code changes:\s*(\d+)\s*lines added,\s*(\d+)\s*lines removed",
    re.IGNORECASE,
)


def _clean(value: str) -> str:
    return re.sub(r"\s+", "", value)


def parse_usage(text: str) -> Optional[dict]:
    """Parse Claude Code's /usage output.

    Returns a dict with the notional total cost plus the subscription
    signals (session + weekly quota % and reset times), the per-model
    token/cost breakdown, durations and code-changes. Returns ``None``
    only when neither a quota block nor a cost line is present (i.e. the
    paste is not recognizable /usage output).
    """
    total_cost = parse_total_cost(text)

    session = SESSION_QUOTA_RE.search(text)
    week = WEEK_QUOTA_RE.search(text)

    models = []
    for m in MODEL_RE.finditer(text):
        models.append(
            {
                "name": m.group(1),
                "input": _clean(m.group(2)),
                "output": _clean(m.group(3)),
                "cache_read": _clean(m.group(4)),
                "cache_write": _clean(m.group(5)),
                "cost": m.group(6).replace(",", "") if m.group(6) else None,
            }
        )

    dur_api = DUR_API_RE.search(text)
    dur_wall = DUR_WALL_RE.search(text)
    changes = CODE_CHANGES_RE.search(text)

    if total_cost is None and session is None and week is None:
        return None

    return {
        "total_cost": total_cost,
        "session_percent": session.group(1) if session else None,
        "session_reset": session.group(2).strip() if session else None,
        "week_percent": week.group(1) if week else None,
        "week_reset": week.group(2).strip() if week else None,
        "models": models,
        "duration_api": dur_api.group(1).strip() if dur_api else None,
        "duration_wall": dur_wall.group(1).strip() if dur_wall else None,
        "lines_added": int(changes.group(1)) if changes else None,
        "lines_removed": int(changes.group(2)) if changes else None,
    }


def read_usage_text(stdscr) -> str:
    """Leave curses mode and read the paste from real stdin so the input is
    not capped by window size — Textbox silently truncates large pastes.
    """
    curses.def_prog_mode()
    curses.endwin()

    print()
    print("=" * 72)
    print("  Paste the FULL /usage output now.")
    print("  When done:  press Enter, then Ctrl-D on an empty line.")
    print("  Cancel:     press Ctrl-C.")
    print("=" * 72)
    print()

    try:
        text = sys.stdin.read()
    except KeyboardInterrupt:
        text = ""

    curses.reset_prog_mode()
    stdscr.refresh()
    return text


def save_usage_to_file(
    session: dict,
    raw_text: str,
    parsed: Optional[dict],
    segment_reset: bool = False,
) -> Path:
    session_file = Path(session["file"])
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    base = sanitize_filename(session["session_name"])
    out_path = session_file.parent / f"{base}_usage_{timestamp}.txt"

    with out_path.open("w", encoding="utf-8") as f:
        f.write(f"Session: {session['session_name']}\n")
        f.write(f"Session ID: {session['session_id']}\n")
        f.write(f"Source: {session['file']}\n")
        # Write UTC with explicit offset so the timestamp is unambiguous
        # when parsed in a container whose local TZ differs from the host
        # (mirrors the cost/context sidecars; see _cost_saved_at in
        # aibaclaudeprompts/backend/app.py).
        f.write(
            f"Saved at: {datetime.now(timezone.utc).isoformat(timespec='seconds')}\n"
        )
        p = parsed or {}
        if p.get("total_cost"):
            f.write(f"Total cost (parsed): ${p['total_cost']}\n")
        if p.get("session_percent") is not None:
            f.write(
                f"Session limit (parsed): {p['session_percent']}% used, "
                f"resets {p.get('session_reset') or '<unknown>'}\n"
            )
        if p.get("week_percent") is not None:
            f.write(
                f"Week limit (parsed): {p['week_percent']}% used, "
                f"resets {p.get('week_reset') or '<unknown>'}\n"
            )
        # Marks this capture as a fresh session segment so the backend
        # counts its full total cost (not the delta vs the prior capture).
        # Mirrors save_cost_to_file's "Segment: reset" header — see
        # _enrich_with_cumulative in aibaclaudeprompts/backend/app.py.
        if segment_reset:
            f.write("Segment: reset\n")
        f.write("=" * 80 + "\n\n")
        f.write(raw_text.rstrip() + "\n")

    return out_path


def list_saved_usage_files(session: dict) -> list[Path]:
    session_file = Path(session["file"])
    base = sanitize_filename(session["session_name"])
    pattern = re.compile(rf"^{re.escape(base)}_usage_\d{{8}}_\d{{6}}\.txt$")
    return sorted(
        [
            p
            for p in session_file.parent.iterdir()
            if p.is_file() and pattern.match(p.name)
        ],
        key=lambda p: p.name,
    )


def _format_parsed(parsed: Optional[dict]) -> str:
    if not parsed:
        return "<not recognized as /usage output>"
    lines = []
    if parsed.get("total_cost"):
        lines.append(f"Total cost: ${parsed['total_cost']}")
    if parsed.get("session_percent") is not None:
        lines.append(
            f"Session: {parsed['session_percent']}% used "
            f"(resets {parsed.get('session_reset')})"
        )
    if parsed.get("week_percent") is not None:
        lines.append(
            f"Week: {parsed['week_percent']}% used "
            f"(resets {parsed.get('week_reset')})"
        )
    if parsed.get("models"):
        lines.append(f"Models: {len(parsed['models'])}")
    return "\n".join(lines) if lines else "<no fields parsed>"


def main(stdscr):
    curses.curs_set(0)
    stdscr.keypad(True)

    projects = get_projects()

    selected_project = 0
    selected_session = 0
    mode = "projects"

    while True:
        if mode == "projects":
            project_names = [
                f"{project_display_name(p)}    ({p.name})" for p in projects
            ]

            draw_menu(
                stdscr,
                f"Claude Code projects from {CLAUDE_PROJECTS_DIR}",
                project_names,
                selected_project,
                "↑/↓ move | Space/Enter select project | q quit",
            )

            key = stdscr.getch()

            if key in (ord("q"), ord("Q")):
                break

            elif key == curses.KEY_UP:
                selected_project = max(0, selected_project - 1)

            elif key == curses.KEY_DOWN:
                if projects:
                    selected_project = min(len(projects) - 1, selected_project + 1)

            elif key in (ord(" "), curses.KEY_ENTER, 10, 13):
                if projects:
                    mode = "sessions"
                    selected_session = 0

        elif mode == "sessions":
            project = projects[selected_project]
            sessions = get_sessions(project)

            session_names = [
                f"{s['session_name']}    |    {s['session_id']}" for s in sessions
            ]

            draw_menu(
                stdscr,
                f"Sessions for: {project_display_name(project)}",
                session_names,
                selected_session,
                "↑/↓ move | Space/Enter paste /usage | l list saved | Backspace back | q quit",
            )

            key = stdscr.getch()

            if key in (ord("q"), ord("Q")):
                break

            elif key in (curses.KEY_BACKSPACE, 127, 8):
                mode = "projects"

            elif key in (ord("l"), ord("L")):
                if sessions:
                    session = sessions[selected_session]
                    saved = list_saved_usage_files(session)
                    lines = [
                        f"Saved usage files for: {session['session_name']}",
                        "",
                        f"Directory: {Path(session['file']).parent}",
                        "",
                    ]
                    if saved:
                        lines.append(f"Found {len(saved)} file(s):")
                        lines.append("")
                        lines.extend(p.name for p in saved)
                    else:
                        lines.append("No saved usage files found.")
                    show_message(stdscr, "\n".join(lines))

            elif key == curses.KEY_UP:
                selected_session = max(0, selected_session - 1)

            elif key == curses.KEY_DOWN:
                if sessions:
                    selected_session = min(len(sessions) - 1, selected_session + 1)

            elif key in (curses.KEY_ENTER, 10, 13, ord(" ")):
                if sessions:
                    session = sessions[selected_session]
                    try:
                        raw = read_usage_text(stdscr)
                    except KeyboardInterrupt:
                        show_message(stdscr, "Cancelled. Nothing saved.")
                        continue

                    if not raw.strip():
                        show_message(stdscr, "Empty input. Nothing saved.")
                        continue

                    parsed = parse_usage(raw)

                    try:
                        out_path = save_usage_to_file(session, raw, parsed)
                    except OSError as exc:
                        show_message(stdscr, f"Failed to save usage: {exc}")
                        continue

                    show_message(
                        stdscr,
                        "\n".join(
                            [
                                "Saved /usage output.",
                                "",
                                _format_parsed(parsed),
                                "",
                                "File:",
                                out_path.name,
                                "",
                                "Directory:",
                                str(out_path.parent),
                            ]
                        ),
                    )


DESCRIPTION = """\
Interactive TUI to capture and store the output of Claude Code's /usage
command for a chosen session.

/usage is the subscription-plan companion to /cost: besides the notional
"Total cost: $X" line it reports the rate-limit quota that matters on a
Pro/Max plan — the current-session and current-week "% used" plus their
reset times — and a per-model token/cost breakdown.

Pick a project, then a session. Press Space/Enter — the script leaves
curses mode and waits on stdin. Paste the /usage output, press Enter,
then Ctrl-D on an empty line. The parsed summary and the raw pasted text
are written to:
    <session_name>_usage_<YYYYMMDD_HHMMSS>.txt
next to the session's .jsonl file.

Mirrors the design of claude_save_prompt_costs.py.
"""

EPILOG = """\
Keys (projects view):
  ↑ / ↓            move selection
  Space / Enter    open the selected project's sessions
  q                quit

Keys (sessions view):
  ↑ / ↓            move selection
  Space / Enter    drop to stdin to capture /usage for that session
  l                list saved usage files for the selected session
  Backspace        back to the projects view
  q                quit
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="claude_save_prompt_usage.py",
        description=DESCRIPTION,
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    return parser.parse_args()


if __name__ == "__main__":
    parse_args()
    curses.wrapper(main)
