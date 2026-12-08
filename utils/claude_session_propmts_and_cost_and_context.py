#!/usr/bin/env python3

import argparse
import json
import re
import sys
from pathlib import Path

from claude_find_sesion_id import (
    CLAUDE_PROJECTS_DIR,
    extract_user_prompts,
    read_session_name,
    sanitize_filename,
)


PARSED_COST_RE = re.compile(r"Total cost \(parsed\):\s*\$?([\d.,]+)", re.IGNORECASE)
RAW_COST_RE = re.compile(r"(?:Total|Estimated) cost:\s*\$?([\d.,]+)", re.IGNORECASE)
# Header line written by save_cost_to_file when the user marks a capture
# as a fresh session segment (a reset hidden behind an ascending cost).
SEGMENT_RESET_RE = re.compile(r"^Segment:\s*reset\s*$", re.IGNORECASE | re.MULTILINE)
# Optional header lines written only by the MCP server's save_cost tool
# (backend/app.py's _mcp_save_cost) -- see save_cost_to_file. Absent on
# every UI/TUI-saved file and every file saved before this was added.
SAVED_VIA_RE = re.compile(r"^Saved Via:\s*(\S+)\s*$", re.IGNORECASE | re.MULTILINE)
PROCESS_START_RE = re.compile(r"^Process Start:\s*([\d.]+)\s*$", re.IGNORECASE | re.MULTILINE)

PARSED_CONTEXT_RE = re.compile(
    r"Tokens \(parsed\):\s*([\d.]+\s*[kKmM]?)\s*/\s*([\d.]+\s*[kKmM]?)\s*\((\d+)\s*%\)",
    re.IGNORECASE,
)
RAW_CONTEXT_RE = re.compile(
    r"([\d.]+\s*[kKmM]?)\s*/\s*([\d.]+\s*[kKmM]?)\s*tokens\s*\((\d+)\s*%\)",
    re.IGNORECASE,
)


def find_session_file(session_id: str) -> Path | None:
    if not CLAUDE_PROJECTS_DIR.exists():
        return None
    for project_dir in CLAUDE_PROJECTS_DIR.iterdir():
        if not project_dir.is_dir():
            continue
        candidate = project_dir / f"{session_id}.jsonl"
        if candidate.exists():
            return candidate
    return None


def _find_latest_sidecar(session_file: Path, kind: str) -> Path | None:
    """Find <session_name>_<kind>_<YYYYMMDD_HHMMSS>.txt with the latest timestamp."""
    name = read_session_name(session_file) or "<no session name>"
    base = sanitize_filename(name)
    pattern = re.compile(rf"^{re.escape(base)}_{kind}_\d{{8}}_\d{{6}}\.txt$")
    candidates = sorted(
        [
            p
            for p in session_file.parent.iterdir()
            if p.is_file() and pattern.match(p.name)
        ],
        key=lambda p: p.name,
    )
    return candidates[-1] if candidates else None


def parse_total_from_cost_file(cost_file: Path) -> float | None:
    text = cost_file.read_text(encoding="utf-8", errors="ignore")
    for pat in (PARSED_COST_RE, RAW_COST_RE):
        match = pat.search(text)
        if not match:
            continue
        try:
            return float(match.group(1).replace(",", ""))
        except ValueError:
            continue
    return None


def parse_segment_reset_from_cost_file(cost_file: Path) -> bool:
    """True when a cost sidecar carries the ``Segment: reset`` header,
    meaning the user marked it as a fresh session segment so its full
    total is counted (not the delta vs the prior capture). Absent header
    → False (auto behavior; all older files)."""
    try:
        text = cost_file.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return False
    return SEGMENT_RESET_RE.search(text) is not None


def parse_saved_via_from_cost_file(cost_file: Path) -> str | None:
    """``mcp`` if this capture was saved through the MCP server's
    save_cost tool, else None (UI/TUI saves, or files predating this
    header). See save_cost_to_file's saved_via param."""
    try:
        text = cost_file.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    match = SAVED_VIA_RE.search(text)
    return match.group(1) if match else None


def parse_process_start_from_cost_file(cost_file: Path) -> float | None:
    """Claude Code's ~/.claude.json ``lastStartTime`` (epoch ms) recorded
    at MCP save time, if any -- see save_cost_to_file's
    recorded_process_start param and _mcp_detect_process_restart in
    backend/app.py."""
    try:
        text = cost_file.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    match = PROCESS_START_RE.search(text)
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def parse_usage_from_context_file(context_file: Path) -> dict | None:
    text = context_file.read_text(encoding="utf-8", errors="ignore")

    result: dict | None = None
    for pat in (PARSED_CONTEXT_RE, RAW_CONTEXT_RE):
        match = pat.search(text)
        if not match:
            continue
        result = {
            "used": re.sub(r"\s+", "", match.group(1)),
            "total": re.sub(r"\s+", "", match.group(2)),
            "percent": match.group(3).strip(),
        }
        break
    if result is None:
        return None

    # Human-readable body: the saved file is a header section + "=" * 80 +
    # the raw /context paste. Split on the separator and keep the body so
    # consumers can render it as-is instead of re-parsing.
    parts = text.split("=" * 80, 1)
    body = parts[1] if len(parts) == 2 else text
    result["human_readable"] = body.strip()

    return result


def _sidecar_body(text: str) -> str:
    """Return the raw-paste body of a sidecar (everything after the
    ``"=" * 80`` separator), falling back to the whole text."""
    parts = text.split("=" * 80, 1)
    return (parts[1] if len(parts) == 2 else text).strip()


def parse_usage_from_usage_file(usage_file: Path) -> dict | None:
    """Read-back parser for a ``_usage_`` sidecar. Delegates to
    ``claude_save_prompt_usage.parse_usage`` (the single source of truth for
    the /usage grammar) on the raw paste body, then attaches
    ``human_readable`` like the context read-back does. Returns ``None`` when
    the paste isn't recognizable /usage output."""
    import claude_save_prompt_usage as usage_mod

    text = usage_file.read_text(encoding="utf-8", errors="ignore")
    body = _sidecar_body(text)
    result = usage_mod.parse_usage(body)
    if result is None:
        return None
    result["human_readable"] = body
    return result


def parse_status_from_status_file(status_file: Path) -> dict | None:
    """Read-back parser for a ``_status_`` sidecar. Delegates to
    ``claude_save_prompt_status.parse_status`` on the raw paste body."""
    import claude_save_prompt_status as status_mod

    text = status_file.read_text(encoding="utf-8", errors="ignore")
    body = _sidecar_body(text)
    result = status_mod.parse_status(body)
    if result is None:
        return None
    result["human_readable"] = body
    return result


DESCRIPTION = """\
Compose a Claude Code session into JSON containing the user prompts (in
order), the total USD cost from the most recent /cost capture, and the
context-window usage from the most recent /context capture — both
saved by their respective TUI scripts:

  - claude_save_prompt_costs.py    captures /cost   -> *_cost_*.txt
  - claude_save_prompt_context.py  captures /context -> *_context_*.txt

This script reads the *.jsonl session file for prompts and the latest
sidecar files for cost and context. Costs no longer come from token
counts in the .jsonl (that calculation was unreliable) — they come
from Claude Code's actual /cost reading.

Prompts come from the session's .jsonl. System-injected user blocks
(lines starting with '<', e.g. <system-reminder>, <command-name>,
<local-command-stdout>) are filtered out — only real user prompts
are emitted, in order.

Output shape (JSON to stdout):
  {
    "session_id":     "<id>",
    "prompts":        ["prompt 1", "prompt 2", ...],
    "total":          1.2345,
    "cost_source":    "/abs/path/to/<name>_cost_<timestamp>.txt",
    "context": {
      "used":           "129.2k",
      "total":          "1m",
      "percent":        "13",
      "human_readable": "Context Usage\\n... full /context paste verbatim ..."
    },
    "context_source": "/abs/path/to/<name>_context_<timestamp>.txt"
  }

The "human_readable" field is the raw /context output as you saw it in
Claude Code (categories block, MCP tools list, skills list, etc.).
No structured parsing — render with `jq -r '.context.human_readable'`.
"""

EPILOG = """\
Prerequisites:
  - claude_save_prompt_costs.py:   run /cost in Claude Code, copy output,
    paste through that script. Writes <name>_cost_<timestamp>.txt next
    to the session's .jsonl.
  - claude_save_prompt_context.py: same workflow for /context. Writes
    <name>_context_<timestamp>.txt.
  If you capture either multiple times, the file with the latest
  timestamp wins.

If a sidecar file is missing:
  cost missing    -> total = 0,        cost_source = null
  context missing -> context = null,   context_source = null
  A warning is printed on stderr in either case.

If a file exists but the headline line cannot be parsed:
  same defaults as missing, but *_source still points to the file
  that failed to parse. A warning is printed on stderr.

Examples:
  # Print the composed JSON
  python3 claude_session_propmts_and_cost_and_context.py <session_id>

  # Just the cost total
  python3 claude_session_propmts_and_cost_and_context.py <id> | jq '.total'

  # Just the prompts list
  python3 claude_session_propmts_and_cost_and_context.py <id> | jq '.prompts'

  # Context-window headline only
  python3 claude_session_propmts_and_cost_and_context.py <id> \\
      | jq '.context | {used, total, percent}'

  # Pretty-print the full /context output as a human reads it
  python3 claude_session_propmts_and_cost_and_context.py <id> \\
      | jq -r '.context.human_readable'

  # Pipe straight into video_script_writer.py
  python3 claude_session_propmts_and_cost_and_context.py <id> \\
      | python3 video_script_writer.py

Tip: use claude_find_sesion_id.py to pick a session ID interactively.
"""


def main():
    parser = argparse.ArgumentParser(
        prog="claude_session_propmts_and_cost_and_context.py",
        description=DESCRIPTION,
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "session_id",
        help="Claude session ID — basename of <session_id>.jsonl in "
        "~/.claude/projects/<project>/. Tip: use claude_find_sesion_id.py "
        "to pick one interactively.",
    )
    args = parser.parse_args()

    session_id = args.session_id
    session_file = find_session_file(session_id)
    if session_file is None:
        print(f"Session not found: {session_id}", file=sys.stderr)
        sys.exit(1)

    prompts = extract_user_prompts(session_file)

    # ── cost ───────────────────────────────────────────────────────
    cost_file = _find_latest_sidecar(session_file, "cost")
    if cost_file is None:
        print(
            f"Warning: no <name>_cost_<timestamp>.txt found in "
            f"{session_file.parent}. Run claude_save_prompt_costs.py first.",
            file=sys.stderr,
        )
        total = 0.0
        cost_source = None
    else:
        parsed = parse_total_from_cost_file(cost_file)
        if parsed is None:
            print(f"Warning: could not parse Total cost from {cost_file}", file=sys.stderr)
            total = 0.0
        else:
            total = parsed
        cost_source = str(cost_file)

    # ── context ────────────────────────────────────────────────────
    context_file = _find_latest_sidecar(session_file, "context")
    if context_file is None:
        print(
            f"Warning: no <name>_context_<timestamp>.txt found in "
            f"{session_file.parent}. Run claude_save_prompt_context.py first.",
            file=sys.stderr,
        )
        context_usage = None
        context_source = None
    else:
        context_usage = parse_usage_from_context_file(context_file)
        if context_usage is None:
            print(f"Warning: could not parse Tokens line from {context_file}", file=sys.stderr)
        context_source = str(context_file)

    output = {
        "session_id": session_id,
        "prompts": prompts,
        "total": round(total, 6),
        "cost_source": cost_source,
        "context": context_usage,
        "context_source": context_source,
    }
    print(json.dumps(output, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
