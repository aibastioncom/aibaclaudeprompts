---
description: Subscription (Pro/Max) -- READ plan quota % (5-hour / 7-day) and notional $ of a session.
argument-hint: "[project] [session_id]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__check_subscription_usage, mcp__plugin_aibastion_aibaclaudeprompts__check_saved_cost
---

Use this on a **Claude Pro/Max/Ultra subscription**. On API billing use `/aibastion:api_read` instead.

Arguments given to this command, if any: $ARGUMENTS

1. Call `check_subscription_usage` from the aibaclaudeprompts MCP server. If a project directory name and/or session_id were given above, pass them as `project`/`session_id`; otherwise pass nothing (it resolves to the most recently modified session).
2. Call `check_saved_cost` with the exact `session_id` step 1 returned.
3. If a call fails because two sessions were touched within ~30 seconds ("ambiguous session"), show the candidates it names and ask which one to use instead of guessing.

Report back plainly, in this order:
- **Plan quota:** the 5-hour session % and 7-day week %, with reset times. Prefer `live_quota` (automatic, from the statusline; mention `updated_at`). If it's null, use `latest_usage` from the last saved `/usage` capture and say when it was saved.
- **Notional cost:** `subscription_cost` from `check_saved_cost`. Say it's what the session would cost at API prices; a subscriber isn't billed it.
- If there's no quota data at all, say so and suggest `/aibastion:subscription_save` (or installing the current statusline script for live quota). Never make up a number.
