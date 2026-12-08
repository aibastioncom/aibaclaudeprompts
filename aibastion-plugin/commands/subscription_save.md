---
description: Subscription (Pro/Max) -- SAVE quota % and notional $ of a session. Paste /usage output, or leave empty to auto-save from the live statusline.
argument-hint: "[paste of /usage output]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__save_subscription_usage
---

Call the `save_subscription_usage` tool from the aibaclaudeprompts MCP server. This is the Subscription-side counterpart of `/aibastion:api_save` -- use it on a Claude Pro/Max/Ultra subscription; on API billing use `/aibastion:api_save` instead.

Everything after this command, if any, is a pasted `/usage` (alias `/cost`) output: $ARGUMENTS

- If $ARGUMENTS is non-empty, pass it unchanged as `usage_text`.
- If $ARGUMENTS is empty, call the tool with no `usage_text` -- it auto-saves from the statusline's live cost + 5-hour/7-day quota. If it fails because there's no live quota, tell the user to run `/usage` and paste the output back to this command. Do NOT make up a figure.
- Only pass `segment_reset=true` if the user says this session was resumed since the last save.
- Only pass `allow_duplicate_total=true` if the user explicitly confirms spend genuinely hasn't changed. If the tool refuses a duplicate on the auto path, report that nothing has moved since the last save instead of retrying with the flag.
- If a project or session was mentioned, pass it as `project`/`session_id`. If the call fails because two sessions were touched within ~30 seconds ("ambiguous session"), show the candidates and ask which one to use.

Report back: the session name, the saved notional $ total, the session/week quota %, and `source` (`paste` or `live_statusline`).
