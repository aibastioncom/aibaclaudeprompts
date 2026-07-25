---
description: Check subscription plan quota % (session/week) for a Claude Code session, from saved /usage pastes.
argument-hint: "[project] [session_id]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__check_subscription_usage
---

Call the `check_subscription_usage` tool from the aibaclaudeprompts MCP server.

Arguments given to this command, if any: $ARGUMENTS

- If a project directory name and/or session_id were given above, pass them as `project`/`session_id`.
- If nothing was given, call the tool with no parameters -- it resolves to the most recently modified session automatically.
- If the call fails because two sessions were touched within the last ~30 seconds ("ambiguous session"), show the candidates it names and ask which one to use instead of guessing.

This is subscription plan quota (%), not $ cost -- don't confuse it with `/aibastion:check_saved_cost` or `/aibastion:check_checkpoint_cost`. Report the session/week usage percentage plainly. If there's no saved `/usage` paste yet, say so and suggest running `/usage` in that session and saving it first.
