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


# The useful provenance lines from Claude Code's /status output. Session
# name + id are already known to this app, so only version / model / MCP
# summary are captured.
STATUS_VERSION_RE = re.compile(r"^\s*Version:\s*(.+?)\s*$", re.MULTILINE)
STATUS_MODEL_RE = re.compile(r"^\s*Model:\s*(.+?)\s*$", re.MULTILINE)
STATUS_MCP_RE = re.compile(r"^\s*MCP servers:\s*(.+?)\s*$", re.MULTILINE)


def parse_status(text: str) -> Optional[dict]:
    """Parse Claude Code's /status output for version, model and MCP
    summary. Returns ``None`` when none of those lines are present."""
    version = STATUS_VERSION_RE.search(text)
    model = STATUS_MODEL_RE.search(text)
    mcp = STATUS_MCP_RE.search(text)
    if not (version or model or mcp):
        return None
    return {
        "version": version.group(1).strip() if version else None,
        "model": model.group(1).strip() if model else None,
        "mcp": mcp.group(1).strip() if mcp else None,
    }


def read_status_text(stdscr) -> str:
    """Leave curses mode and read the paste from real stdin so the input is
    not capped by window size — Textbox silently truncates large pastes.
    """
    curses.def_prog_mode()
    curses.endwin()

    print()
    print("=" * 72)
    print("  Paste the FULL /status output now.")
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


def save_status_to_file(
    session: dict,
    raw_text: str,
    parsed: Optional[dict],
) -> Path:
    session_file = Path(session["file"])
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    base = sanitize_filename(session["session_name"])
    out_path = session_file.parent / f"{base}_status_{timestamp}.txt"

    with out_path.open("w", encoding="utf-8") as f:
        f.write(f"Session: {session['session_name']}\n")
        f.write(f"Session ID: {session['session_id']}\n")
        f.write(f"Source: {session['file']}\n")
        f.write(
            f"Saved at: {datetime.now(timezone.utc).isoformat(timespec='seconds')}\n"
        )
        p = parsed or {}
        if p.get("version"):
            f.write(f"Version (parsed): {p['version']}\n")
        if p.get("model"):
            f.write(f"Model (parsed): {p['model']}\n")
        if p.get("mcp"):
            f.write(f"MCP servers (parsed): {p['mcp']}\n")
        f.write("=" * 80 + "\n\n")
        f.write(raw_text.rstrip() + "\n")

    return out_path


def list_saved_status_files(session: dict) -> list[Path]:
    session_file = Path(session["file"])
    base = sanitize_filename(session["session_name"])
    pattern = re.compile(rf"^{re.escape(base)}_status_\d{{8}}_\d{{6}}\.txt$")
    return sorted(
        [
            p
            for p in session_file.parent.iterdir()
            if p.is_file() and pattern.match(p.name)
        ],
        key=lambda p: p.name,
    )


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
                "↑/↓ move | Space/Enter paste /status | l list saved | Backspace back | q quit",
            )

            key = stdscr.getch()

            if key in (ord("q"), ord("Q")):
                break

            elif key in (curses.KEY_BACKSPACE, 127, 8):
                mode = "projects"

            elif key in (ord("l"), ord("L")):
                if sessions:
                    session = sessions[selected_session]
                    saved = list_saved_status_files(session)
                    lines = [
                        f"Saved status files for: {session['session_name']}",
                        "",
                        f"Directory: {Path(session['file']).parent}",
                        "",
                    ]
                    if saved:
                        lines.append(f"Found {len(saved)} file(s):")
                        lines.append("")
                        lines.extend(p.name for p in saved)
                    else:
                        lines.append("No saved status files found.")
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
                        raw = read_status_text(stdscr)
                    except KeyboardInterrupt:
                        show_message(stdscr, "Cancelled. Nothing saved.")
                        continue

                    if not raw.strip():
                        show_message(stdscr, "Empty input. Nothing saved.")
                        continue

                    parsed = parse_status(raw)

                    try:
                        out_path = save_status_to_file(session, raw, parsed)
                    except OSError as exc:
                        show_message(stdscr, f"Failed to save status: {exc}")
                        continue

                    summary = (
                        "\n".join(
                            f"{k.title()}: {v}"
                            for k, v in (parsed or {}).items()
                            if v
                        )
                        or "<not recognized as /status output>"
                    )
                    show_message(
                        stdscr,
                        "\n".join(
                            [
                                "Saved /status output.",
                                "",
                                summary,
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
Interactive TUI to capture and store the output of Claude Code's /status
command for a chosen session.

Captures the provenance lines — Claude Code Version, resolved Model, and
MCP server summary — and writes both the parsed values and the raw paste
to:
    <session_name>_status_<YYYYMMDD_HHMMSS>.txt
next to the session's .jsonl file.

Mirrors the design of claude_save_prompt_costs.py.
"""

EPILOG = """\
Keys (sessions view):
  ↑ / ↓            move selection
  Space / Enter    drop to stdin to capture /status for that session
  l                list saved status files for the selected session
  Backspace        back to the projects view
  q                quit
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="claude_save_prompt_status.py",
        description=DESCRIPTION,
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    return parser.parse_args()


if __name__ == "__main__":
    parse_args()
    curses.wrapper(main)
