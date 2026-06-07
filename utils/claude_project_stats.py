#!/usr/bin/env python3
"""Per-project analytics over Claude Code session transcripts.

Walks every ``<session_id>.jsonl`` in a project directory and aggregates
agent/subagent usage plus broad activity (messages, turns, tool usage,
token totals, model breakdown, time range). Read-only; nothing here writes
sidecars or touches cost (cost stays the responsibility of the /cost
sidecars and ``claude_save_prompt_costs``).

The transcript format: one standalone JSON object per line. Relevant
shapes used here:
  - assistant message:  {"type": "assistant", "message": {"model": ...,
        "usage": {...}, "content": [{"type": "tool_use", "name": ...,
        "input": {...}}, ...]}}
  - user message:       {"type": "user", ...}
  - turn marker:        {"type": "system", "subtype": "turn_duration",
        "durationMs": N}
Lines that don't parse are skipped — transcripts can contain partial or
odd lines.
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import claude_find_sesion_id as finder

# tool_use names that represent the agent/task subsystem, surfaced
# separately from the general tool breakdown.
_TASK_TOOLS = {"TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "TaskStop"}


def _counter_to_list(counter: Counter) -> list[dict]:
    """Counter -> [{"name", "count"}] sorted by count desc, then name."""
    return [
        {"name": name, "count": count}
        for name, count in sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))
    ]


def compute_project_stats(project_dir: Path) -> dict:
    """Aggregate transcript statistics across all sessions in a project."""
    sessions = finder.get_sessions(project_dir)

    user_messages = 0
    assistant_messages = 0
    turns = 0
    turn_duration_ms = 0

    agent_invocations = 0
    subagent_types: Counter = Counter()
    task_ops: Counter = Counter()
    tools: Counter = Counter()
    models: Counter = Counter()

    tokens = {
        "input": 0,
        "output": 0,
        "cache_read": 0,
        "cache_creation": 0,
    }

    first_ts: str | None = None
    last_ts: str | None = None

    for session in sessions:
        jsonl_file = Path(session["file"])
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

                    ts = obj.get("timestamp")
                    if isinstance(ts, str) and ts:
                        # ISO-8601 UTC strings sort lexicographically.
                        if first_ts is None or ts < first_ts:
                            first_ts = ts
                        if last_ts is None or ts > last_ts:
                            last_ts = ts

                    obj_type = obj.get("type")

                    if obj_type == "user":
                        user_messages += 1
                        continue

                    if obj_type == "system":
                        if obj.get("subtype") == "turn_duration":
                            turns += 1
                            dur = obj.get("durationMs")
                            if isinstance(dur, (int, float)):
                                turn_duration_ms += dur
                        continue

                    if obj_type != "assistant":
                        continue

                    assistant_messages += 1
                    message = obj.get("message") or {}

                    model = message.get("model")
                    if isinstance(model, str) and model and model != "<synthetic>":
                        models[model] += 1

                    usage = message.get("usage") or {}
                    tokens["input"] += usage.get("input_tokens", 0) or 0
                    tokens["output"] += usage.get("output_tokens", 0) or 0
                    tokens["cache_read"] += usage.get("cache_read_input_tokens", 0) or 0
                    tokens["cache_creation"] += (
                        usage.get("cache_creation_input_tokens", 0) or 0
                    )

                    content = message.get("content")
                    if not isinstance(content, list):
                        continue
                    for block in content:
                        if not isinstance(block, dict):
                            continue
                        if block.get("type") != "tool_use":
                            continue
                        name = block.get("name")
                        if not isinstance(name, str):
                            continue
                        tools[name] += 1
                        if name == "Agent":
                            agent_invocations += 1
                            sub = (block.get("input") or {}).get("subagent_type")
                            if isinstance(sub, str) and sub:
                                subagent_types[sub] += 1
                            else:
                                subagent_types["(unspecified)"] += 1
                        elif name in _TASK_TOOLS:
                            task_ops[name] += 1
        except OSError:
            continue

    avg_turn_ms = round(turn_duration_ms / turns) if turns else 0

    return {
        "project": project_dir.name,
        "session_count": len(sessions),
        "messages": {
            "user": user_messages,
            "assistant": assistant_messages,
            "total": user_messages + assistant_messages,
        },
        "turns": {
            "count": turns,
            "total_duration_ms": turn_duration_ms,
            "avg_duration_ms": avg_turn_ms,
        },
        "agents": {
            "invocations": agent_invocations,
            "by_type": _counter_to_list(subagent_types),
            "task_ops": _counter_to_list(task_ops),
        },
        "tools": _counter_to_list(tools),
        "tokens": tokens,
        "models": _counter_to_list(models),
        "activity": {
            "first_timestamp": first_ts,
            "last_timestamp": last_ts,
        },
    }
