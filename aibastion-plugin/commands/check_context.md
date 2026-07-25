---
description: Check context-window token usage % for a Claude Code session, from saved /context pastes.
argument-hint: "[project] [session_id]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__check_context
---

Call the `check_context` tool from the aibaclaudeprompts MCP server.

Arguments given to this command, if any: $ARGUMENTS

- If a project directory name and/or session_id were given above, pass them as `project`/`session_id`.
- If nothing was given, call the tool with no parameters -- it resolves to the most recently modified session automatically.
- If the call fails because two sessions were touched within the last ~30 seconds ("ambiguous session"), show the candidates it names and ask which one to use instead of guessing.

Report the context-window usage percentage plainly. If there's no saved `/context` paste yet, say so and suggest running `/context` in that session and saving it (via the web UI or this MCP server) first.
