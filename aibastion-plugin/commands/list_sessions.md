---
description: List Claude Code sessions for one project, or the 50 most recently modified sessions across every project.
argument-hint: "[project]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__list_sessions
---

Call the `list_sessions` tool from the aibaclaudeprompts MCP server.

Arguments given to this command, if any: $ARGUMENTS

- If a project directory name was given above, pass it as `project` -- you'll get full detail (cost, staleness, usage) for that project's sessions.
- If nothing was given, call it with no arguments -- you'll get a lightweight cross-project listing of the 50 most recently modified sessions, useful for finding a `session_id` without knowing which project it's in.

Present the result as a table (session name/id, project if cross-project, mtime, and cost if present).
