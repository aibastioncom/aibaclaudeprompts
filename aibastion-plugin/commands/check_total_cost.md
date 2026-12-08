---
description: Check total $ cost summed across every session in one Claude Code project.
argument-hint: "[project] [session_id]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__check_total_cost
---

Call the `check_total_cost` tool from the aibaclaudeprompts MCP server.

Arguments given to this command, if any: $ARGUMENTS

- If a project directory name was given above, pass it as `project`.
- Otherwise, if a session_id was given, pass it as `session_id` -- the tool resolves that session's project.
- If nothing was given, call the tool with no parameters -- it resolves to the project of the most recently modified session on this machine, i.e. "the project I'm currently working in."

This is the whole-project total, not one session's cost -- for a single session's current cost use `/aibastion:api_read` (API billing) or `/aibastion:subscription_read` (subscription) instead. Report the total plainly, and mention the session count it was summed across if the tool returns one.
