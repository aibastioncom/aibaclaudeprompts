---
description: Check Claude Code's own automatic $ cost signals (live statusline cost + last checkpoint) for a session -- the best "what's my current cost" answer.
argument-hint: "[project] [session_id]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__check_checkpoint_cost
---

Call the `check_checkpoint_cost` tool from the aibaclaudeprompts MCP server.

Arguments given to this command, if any: $ARGUMENTS

- If a project directory name and/or session_id were given above, pass them as `project`/`session_id`.
- If nothing was given, call the tool with no parameters -- it resolves to the most recently modified session automatically.
- If the call fails because two sessions were touched within the last ~30 seconds ("ambiguous session"), show the candidates it names and ask which one to use instead of guessing.

Prefer `live_cost` in the response when it's not null -- that's the freshest number, sourced from the statusline hook. Fall back to `recorded_checkpoint` when `live_cost` is null. If both are null, say so plainly (no automatic figure exists yet) and suggest `/aibastion:check_saved_cost` for the last manually-pasted total instead. Never substitute one field for the other without saying which one you're reporting.
