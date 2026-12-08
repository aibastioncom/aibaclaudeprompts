---
description: API billing -- SAVE the current $ cost of a session. Paste /cost (or /usage) output, or leave empty to auto-save from the live statusline/checkpoint.
argument-hint: "[paste of /cost output]"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__save_cost, mcp__plugin_aibastion_aibaclaudeprompts__check_checkpoint_cost
---

Use this on **API (pay-as-you-go) billing**. On a Pro/Max subscription use `/aibastion:subscription_save` instead.

Everything after this command, if any, is a pasted `/cost` output: $ARGUMENTS

- If $ARGUMENTS is non-empty, treat it as a fresh `/cost` paste: call `save_cost` with `cost_text` set to that raw text.
  - Only pass `segment_reset=true` if the user tells you this session was resumed since the last save (a fresh Claude Code process can hide a reset behind an ascending cost). The tool auto-detects most restarts on its own.
  - Only pass `allow_duplicate_total=true` if the user explicitly confirms spend genuinely hasn't changed since the last save -- the tool refuses an exact-duplicate total by default because that's normally a sign of a stale/fabricated paste, not real data.
- If $ARGUMENTS is empty, do NOT ask the user to paste anything first -- auto-save instead:
  1. Call `check_checkpoint_cost` with no parameters (it resolves to the most recently modified session automatically).
  2. Prefer `live_cost`; if it's null, fall back to `recorded_checkpoint.last_cost`. If both are null, THEN tell the user there's no automatic figure yet and ask them to run `/cost` and paste the output back to this command -- do NOT fabricate a total.
  3. Otherwise format the chosen value as `cost_text` in the exact form `Total cost: $X.XX` (two decimal places) and call `save_cost` with that `cost_text`, plus the exact `session_id` `check_checkpoint_cost` just returned (so `save_cost` doesn't re-resolve "current session" a second time).
  4. If `save_cost` refuses here because the total exactly matches the last saved capture, report that the baseline hasn't moved since the last save rather than silently retrying with `allow_duplicate_total=true` -- that flag is a deliberate human-confirmation gate, not something this auto path should set on its own.
- If a project or session was mentioned by name, pass it as `project`/`session_id` to whichever tool call above applies; otherwise let it resolve to the current session.

Report back the saved total and session name once it succeeds -- and, for the auto-save path, which source it came from (`live_cost` or `recorded_checkpoint`).
