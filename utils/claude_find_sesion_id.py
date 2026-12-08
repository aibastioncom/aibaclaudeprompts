#!/usr/bin/env python3

import argparse
import curses
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional


CLAUDE_PROJECTS_DIR = Path.home() / ".claude" / "projects"


def project_display_name(path: Path) -> str:
    return path.name


def get_projects() -> list[Path]:
    """
    Return ALL project folders from ~/.claude/projects.
    """
    if not CLAUDE_PROJECTS_DIR.exists():
        return []

    return sorted(
        [p for p in CLAUDE_PROJECTS_DIR.iterdir() if p.is_dir()],
        key=lambda p: p.name.lower(),
    )


def read_session_name(jsonl_file: Path) -> Optional[str]:
    last_name = None

    try:
        with jsonl_file.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue

                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue

                for key in ("customTitle", "title", "name", "summary"):
                    value = obj.get(key)
                    if isinstance(value, str) and value.strip():
                        last_name = value.strip()

    except OSError:
        return None

    return last_name


def extract_text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, dict) and block.get("type") == "text":
                parts.append(block.get("text", ""))
        return " ".join(parts)
    return ""


# Claude Code wraps pasted text in <pasted_content id="..."> ... </pasted_content id="...">.
# A prompt that is *only* a paste therefore starts with "<" and used to be
# dropped as system-injected; unwrap the tags so the pasted text is kept.
_PASTED_TAG_RE = re.compile(r"[ \t]*</?pasted_content\b[^>]*>[ \t]*\n?")


def prompt_text_from_record(obj: dict) -> Optional[str]:
    """Return the human-typed prompt text of a .jsonl record, or None.

    Skips non-user records, meta records (``isMeta``: system reminders,
    subagent hand-backs, ...), records whose ``origin.kind`` is not
    ``human`` (peer/agent messages, task notifications), and
    system-injected blocks whose text starts with "<" (command output etc.).
    """
    if obj.get("type") != "user" or obj.get("isMeta"):
        return None
    origin = obj.get("origin")
    if isinstance(origin, dict) and origin.get("kind") not in (None, "human"):
        return None
    text = extract_text(obj.get("message", {}).get("content", ""))
    text = _PASTED_TAG_RE.sub("", text).strip()
    if not text or text.startswith("<"):
        return None
    return text


def extract_user_prompts(jsonl_file: Path) -> list[str]:
    prompts: list[str] = []

    try:
        with jsonl_file.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue

                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue

                text = prompt_text_from_record(obj)
                if text:
                    prompts.append(text)

    except OSError:
        return []

    return prompts


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r"[^\w\-.]+", "_", name).strip("_.")
    return cleaned or "session"


def save_prompts_to_file(session: dict) -> Path:
    session_file = Path(session["file"])
    prompts = extract_user_prompts(session_file)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    base = sanitize_filename(session["session_name"])
    out_path = session_file.parent / f"{base}_{timestamp}.txt"

    with out_path.open("w", encoding="utf-8") as f:
        f.write(f"Session: {session['session_name']}\n")
        f.write(f"Session ID: {session['session_id']}\n")
        f.write(f"Source: {session['file']}\n")
        f.write("=" * 80 + "\n\n")
        for i, prompt in enumerate(prompts, 1):
            f.write(f"--- Prompt {i} ---\n")
            f.write(prompt.rstrip() + "\n\n")

    return out_path


def list_saved_prompt_files(session: dict) -> list[Path]:
    session_file = Path(session["file"])
    base = sanitize_filename(session["session_name"])
    pattern = re.compile(rf"^{re.escape(base)}_\d{{8}}_\d{{6}}\.txt$")
    return sorted(
        [p for p in session_file.parent.iterdir() if p.is_file() and pattern.match(p.name)],
        key=lambda p: p.name,
    )


def get_sessions(project_dir: Path) -> list[dict]:
    sessions = []

    # Previous behavior: only jsonl files directly inside selected project folder.
    for jsonl_file in sorted(project_dir.glob("*.jsonl")):
        session_id = jsonl_file.stem
        session_name = read_session_name(jsonl_file) or "<no session name>"

        sessions.append(
            {
                "session_id": session_id,
                "session_name": session_name,
                "file": str(jsonl_file),
            }
        )

    return sessions


def draw_menu(
    stdscr,
    title: str,
    items: list[str],
    selected: int,
    footer: str,
):
    stdscr.clear()
    height, width = stdscr.getmaxyx()

    safe_width = max(1, width - 1)

    stdscr.addstr(0, 0, title[:safe_width], curses.A_BOLD)
    stdscr.addstr(1, 0, "-" * min(safe_width, 100))

    visible_height = max(1, height - 5)

    if not items:
        stdscr.addstr(3, 0, "No items found."[:safe_width])
    else:
        selected = max(0, min(selected, len(items) - 1))

        start = max(0, selected - visible_height + 1)
        end = min(len(items), start + visible_height)

        for idx in range(start, end):
            row = idx - start + 2
            prefix = "➤ " if idx == selected else "  "
            line = prefix + items[idx]
            line = line[:safe_width]

            if idx == selected:
                stdscr.addstr(row, 0, line, curses.A_REVERSE)
            else:
                stdscr.addstr(row, 0, line)

    stdscr.addstr(height - 2, 0, "-" * min(safe_width, 100))
    stdscr.addstr(height - 1, 0, footer[:safe_width])
    stdscr.refresh()


def show_message(stdscr, message: str):
    stdscr.clear()
    height, width = stdscr.getmaxyx()
    safe_width = max(1, width - 1)

    wrapped: list[str] = []
    for line in message.splitlines():
        if not line:
            wrapped.append("")
            continue
        for i in range(0, len(line), safe_width):
            wrapped.append(line[i : i + safe_width])

    for i, line in enumerate(wrapped[: height - 2]):
        stdscr.addstr(i, 0, line)

    stdscr.addstr(height - 1, 0, "Press any key to continue..."[:safe_width])
    stdscr.refresh()
    stdscr.getch()


def debug_print():
    print(f"Claude projects dir: {CLAUDE_PROJECTS_DIR}")

    if not CLAUDE_PROJECTS_DIR.exists():
        print("ERROR: ~/.claude/projects does not exist")
        return

    projects = get_projects()
    print(f"Projects found: {len(projects)}")

    for project in projects:
        sessions = get_sessions(project)
        print()
        print(f"Project:  {project_display_name(project)}")
        print(f"Folder:   {project}")
        print(f"Sessions: {len(sessions)}")

        for session in sessions:
            print(f"  - {session['session_name']} | {session['session_id']}")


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
                f"{project_display_name(p)}    ({p.name})"
                for p in projects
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
                f"{s['session_name']}    |    {s['session_id']}"
                for s in sessions
            ]

            draw_menu(
                stdscr,
                f"Sessions for: {project_display_name(project)}",
                session_names,
                selected_session,
                "↑/↓ move | Space/Enter resume cmd | s save prompts | l list saved | Backspace back | q quit",
            )

            key = stdscr.getch()

            if key in (ord("q"), ord("Q")):
                break

            elif key in (curses.KEY_BACKSPACE, 127, 8):
                mode = "projects"

            elif key in (ord("l"), ord("L")):
                if sessions:
                    session = sessions[selected_session]
                    saved = list_saved_prompt_files(session)
                    lines = [
                        f"Saved prompt files for: {session['session_name']}",
                        "",
                        f"Directory: {Path(session['file']).parent}",
                        "",
                    ]
                    if saved:
                        lines.append(f"Found {len(saved)} file(s):")
                        lines.append("")
                        lines.extend(p.name for p in saved)
                    else:
                        lines.append("No saved prompt files found.")
                    show_message(stdscr, "\n".join(lines))

            elif key in (ord("s"), ord("S")):
                if sessions:
                    session = sessions[selected_session]
                    try:
                        out_path = save_prompts_to_file(session)
                        show_message(
                            stdscr,
                            "\n".join(
                                [
                                    "Saved prompts.",
                                    "",
                                    "File:",
                                    out_path.name,
                                    "",
                                    "Directory:",
                                    str(out_path.parent),
                                ]
                            ),
                        )
                    except OSError as exc:
                        show_message(stdscr, f"Failed to save prompts: {exc}")

            elif key == curses.KEY_UP:
                selected_session = max(0, selected_session - 1)

            elif key == curses.KEY_DOWN:
                if sessions:
                    selected_session = min(len(sessions) - 1, selected_session + 1)

            elif key in (curses.KEY_ENTER, 10, 13, ord(" ")):
                if sessions:
                    session = sessions[selected_session]
                    command = f"claude --resume {session['session_id']}"

                    show_message(
                        stdscr,
                        "\n".join(
                            [
                                "Selected session:",
                                "",
                                f"Name:       {session['session_name']}",
                                f"Session ID: {session['session_id']}",
                                f"File:       {session['file']}",
                                "",
                                "Resume command:",
                                "",
                                command,
                            ]
                        ),
                    )


DESCRIPTION = """\
Interactive TUI to browse Claude Code projects and sessions stored in
~/.claude/projects.

Pick a project, then a session. From the session list you can:
  * print a `claude --resume <id>` command for the selected session
  * save all user prompts from that session into a timestamped .txt file
    (written next to the session's .jsonl, inside the project directory)
  * list previously saved prompt files for the selected session
"""

EPILOG = """\
Keys (projects view):
  ↑ / ↓            move selection
  Space / Enter    open the selected project's sessions
  q                quit

Keys (sessions view):
  ↑ / ↓            move selection
  Space / Enter    show `claude --resume <id>` command for that session
  s                save user prompts of selected session to
                   <session_name>_<YYYYMMDD_HHMMSS>.txt in the project dir
  l                list saved prompt files for the selected session
  Backspace        back to the projects view
  q                quit

Examples:
  # Launch the interactive picker
  python3 claude_find_sesion_id.py

  # Print all projects and sessions to stdout (no TUI), useful for scripting
  python3 claude_find_sesion_id.py --debug

  # Typical workflow:
  #   1) run the script
  #   2) Enter on the project you care about
  #   3) navigate to a session, press 's' to dump its prompts to a txt file
  #   4) press 'l' later to see all prompt dumps for that session
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="claude_find_sesion_id.py",
        description=DESCRIPTION,
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--debug",
        action="store_true",
        help="Print all projects and their sessions to stdout instead of "
        "launching the interactive TUI.",
    )
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    if args.debug:
        debug_print()
    else:
        curses.wrapper(main)
