---
description: Check the consolidated $ cost from the last saved /cost paste for a Claude Code session.
argument-hint: "[project] [session_id]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__check_saved_cost
---

Call the `check_saved_cost` tool from the aibaclaudeprompts MCP server.

Arguments given to this command, if any: $ARGUMENTS

- If a project directory name and/or session_id were given above, pass them as `project`/`session_id`.
- If nothing was given, call the tool with no parameters -- it resolves to the most recently modified session automatically.
- If the call fails because two sessions were touched within the last ~30 seconds ("ambiguous session"), show the candidates it names and ask which one to use instead of guessing.

Report back plainly: the session name, the consolidated cost, and whether `cost_stale` is true (meaning more than one prompt has run since this figure was captured, so it may be out of date). If `cost_stale` is true, mention that `/aibastion:check_checkpoint_cost` may have a fresher automatic figure.
