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


# Matches the headline line of /context, e.g. "83.7k/1m tokens (8%)"
TOKEN_USAGE_RE = re.compile(
    r"([\d.]+\s*[kKmM]?)\s*/\s*([\d.]+\s*[kKmM]?)\s*tokens\s*\((\d+)\s*%\)",
    re.IGNORECASE,
)


def parse_token_usage(text: str) -> Optional[dict]:
    match = TOKEN_USAGE_RE.search(text)
    if not match:
        return None
    return {
        "used": re.sub(r"\s+", "", match.group(1)),
        "total": re.sub(r"\s+", "", match.group(2)),
        "percent": match.group(3).strip(),
    }


def read_context_text(stdscr) -> str:
    """Leave curses mode and read the paste from real stdin so the input is
    not capped by window size — Textbox silently truncates large pastes.
    """
    curses.def_prog_mode()
    curses.endwin()

    print()
    print("=" * 72)
    print("  Paste the FULL /context output now.")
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


def save_context_to_file(
    session: dict,
    raw_text: str,
    usage: Optional[dict],
) -> Path:
    session_file = Path(session["file"])
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    base = sanitize_filename(session["session_name"])
    out_path = session_file.parent / f"{base}_context_{timestamp}.txt"

    with out_path.open("w", encoding="utf-8") as f:
        f.write(f"Session: {session['session_name']}\n")
        f.write(f"Session ID: {session['session_id']}\n")
        f.write(f"Source: {session['file']}\n")
        # Write UTC with explicit offset so the timestamp is unambiguous
        # when parsed in a container whose local TZ differs from the host
        # that ran the save (mirrors the cost sidecar; see _cost_saved_at
        # in aibaclaudeprompts/backend/app.py).
        f.write(
            f"Saved at: {datetime.now(timezone.utc).isoformat(timespec='seconds')}\n"
        )
        if usage:
            f.write(
                f"Tokens (parsed): {usage['used']}/{usage['total']} "
                f"({usage['percent']}%)\n"
            )
        else:
            f.write("Tokens (parsed): <not found>\n")
        f.write("=" * 80 + "\n\n")
        f.write(raw_text.rstrip() + "\n")

    return out_path


def list_saved_context_files(session: dict) -> list[Path]:
    session_file = Path(session["file"])
    base = sanitize_filename(session["session_name"])
    pattern = re.compile(rf"^{re.escape(base)}_context_\d{{8}}_\d{{6}}\.txt$")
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
                "↑/↓ move | Space/Enter paste /context | l list saved | Backspace back | q quit",
            )

            key = stdscr.getch()

            if key in (ord("q"), ord("Q")):
                break

            elif key in (curses.KEY_BACKSPACE, 127, 8):
                mode = "projects"

            elif key in (ord("l"), ord("L")):
                if sessions:
                    session = sessions[selected_session]
                    saved = list_saved_context_files(session)
                    lines = [
                        f"Saved context files for: {session['session_name']}",
                        "",
                        f"Directory: {Path(session['file']).parent}",
                        "",
                    ]
                    if saved:
                        lines.append(f"Found {len(saved)} file(s):")
                        lines.append("")
                        lines.extend(p.name for p in saved)
                    else:
                        lines.append("No saved context files found.")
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
                        raw = read_context_text(stdscr)
                    except KeyboardInterrupt:
                        show_message(stdscr, "Cancelled. Nothing saved.")
                        continue

                    if not raw.strip():
                        show_message(stdscr, "Empty input. Nothing saved.")
                        continue

                    usage = parse_token_usage(raw)

                    try:
                        out_path = save_context_to_file(session, raw, usage)
                    except OSError as exc:
                        show_message(stdscr, f"Failed to save context: {exc}")
                        continue

                    parsed_line = (
                        f"Tokens (parsed): {usage['used']}/{usage['total']} ({usage['percent']}%)"
                        if usage
                        else "Tokens (parsed): <not found in pasted text>"
                    )
                    show_message(
                        stdscr,
                        "\n".join(
                            [
                                "Saved /context output.",
                                "",
                                parsed_line,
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
Interactive TUI to capture and store the output of Claude Code's
/context command for a chosen session.

Pick a project, then a session. Press Space/Enter — the script leaves
curses mode and waits on stdin. Paste the /context output using your
terminal's paste shortcut, press Enter, then Ctrl-D on an empty line
to finish. The script extracts the headline token usage line
(e.g. "83.7k/1m tokens (8%)") and writes both the parsed value and
the raw pasted text to:
    <session_name>_context_<YYYYMMDD_HHMMSS>.txt
next to the session's .jsonl file.

Reading from real stdin (instead of a curses textbox) lets you paste
arbitrarily long /context output — the previous Textbox-based capture
silently truncated content past the visible window.

Mirrors the design of claude_save_prompt_costs.py.
"""

EPILOG = """\
Keys (projects view):
  ↑ / ↓            move selection
  Space / Enter    open the selected project's sessions
  q                quit

Keys (sessions view):
  ↑ / ↓            move selection
  Space / Enter    drop to stdin to capture /context for that session
  l                list saved context files for the selected session
  Backspace        back to the projects view
  q                quit

Paste capture (after Space/Enter on a session):
  paste shortcut   terminal-dependent (e.g. Ctrl-Shift-V)
  Enter, Ctrl-D    finish and save (Ctrl-D must be on an empty line)
  Ctrl-C           cancel without saving

Typical workflow:
  1) In Claude Code, run /context and copy the output to clipboard.
  2) Run this script and pick the matching project + session.
  3) Press Space/Enter, paste, press Enter, then Ctrl-D.
  4) Press 'l' later to list saved context files for that session.
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="claude_save_prompt_context.py",
        description=DESCRIPTION,
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    return parser.parse_args()


if __name__ == "__main__":
    parse_args()
    curses.wrapper(main)
