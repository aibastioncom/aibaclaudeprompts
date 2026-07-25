#!/usr/bin/env python3
"""Print the real $ cost Claude Code has recorded for this project.

Source: `~/.claude.json` -> projects["<cwd>"].lastCost. Claude Code writes
this itself (not pasted, not estimated from tokens) as a checkpoint each
time a session ends or gets backgrounded -- confirmed by diffing
~/.claude/backups/.claude.json.backup.* snapshots. It is NOT updated
continuously while a session is still actively running, so it can lag
the true live total until the next checkpoint.

This checkpoint is keyed by PROJECT DIRECTORY, not by session -- if more
than one Claude Code process is open against this same project, whichever
one most recently ended/backgrounded owns this one shared slot. Re-running
this script can report a different session_id/cost each time in that case;
that's expected, not a bug.

Pass a session_id as the first argument to disambiguate: the checkpoint's
own session_id is then validated against it, and a mismatch is reported
explicitly instead of silently printing a number that may belong to an
unrelated, concurrently-running session in the same project.

If a status-line-shaped JSON blob is piped to stdin instead (the way
Claude Code feeds ~/.claude/statusline-command.sh), that live value is
used in preference -- see STATUSLINE_NOTES.md.
"""

import json
import sys
from pathlib import Path

CLAUDE_JSON = Path.home() / ".claude.json"


def cost_from_stdin() -> float | None:
    if sys.stdin.isatty():
        return None
    raw = sys.stdin.read().strip()
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return data.get("cost", {}).get("total_cost_usd")


def cost_from_claude_json(cwd: str) -> tuple[float, str] | None:
    data = json.loads(CLAUDE_JSON.read_text())
    project = data.get("projects", {}).get(cwd)
    if not project or project.get("lastCost") is None:
        return None
    return project["lastCost"], project.get("lastSessionId", "<unknown>")


def main() -> None:
    cost = cost_from_stdin()
    if cost is not None:
        print(f"${cost:.2f}  (live, from piped status-line JSON)")
        return

    expected_session_id = sys.argv[1] if len(sys.argv) > 1 else None
    cwd = str(Path.cwd())
    found = cost_from_claude_json(cwd)
    if found is None:
        print(f"no recorded cost for project {cwd}")
        return

    cost, session_id = found
    if expected_session_id and session_id != expected_session_id:
        print(
            f"no matching checkpoint for session {expected_session_id} -- "
            f"the last checkpoint for this project belongs to a different "
            f"session ({session_id}, ${cost:.2f}), likely a concurrently "
            "running Claude Code process in this same project directory."
        )
        return

    print(f"${cost:.2f}  (last checkpointed cost for session {session_id})")
    if not expected_session_id:
        print(
            "  Note: this is per-PROJECT, not per-session. If more than one "
            "Claude Code process is open in this project directory, whichever "
            "one most recently ended/backgrounded owns this number and "
            "session_id -- pass a session_id argument to disambiguate, or "
            "re-running this can show a different session each time."
        )


if __name__ == "__main__":
    main()
