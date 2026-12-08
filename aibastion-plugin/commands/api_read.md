---
description: API billing -- READ the $ cost of a session (live figure + saved total).
argument-hint: "[project] [session_id]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__check_checkpoint_cost, mcp__plugin_aibastion_aibaclaudeprompts__check_saved_cost
---

Use this on **API (pay-as-you-go) billing**. On a Pro/Max subscription use `/aibastion:subscription_read` instead.

Arguments given to this command, if any: $ARGUMENTS

1. Call `check_checkpoint_cost` from the aibaclaudeprompts MCP server. If a project directory name and/or session_id were given above, pass them as `project`/`session_id`; otherwise pass nothing (it resolves to the most recently modified session).
2. Call `check_saved_cost` with the exact `session_id` step 1 returned.
3. If a call fails because two sessions were touched within ~30 seconds ("ambiguous session"), show the candidates it names and ask which one to use instead of guessing.

Report back plainly, in this order:
- **Current cost:** `live_cost` (with `live_cost_updated_at`). If it's null, use `recorded_checkpoint.last_cost` and say it's the last checkpoint, which can lag a running session.
- **Saved total:** `consolidated_cost` from the saved `/cost` captures, and whether `cost_stale` is true (more prompts have run since the last save).
- If both automatic figures are null and nothing is saved, say there's no cost figure yet and suggest `/aibastion:api_save`. Never make up a number.
