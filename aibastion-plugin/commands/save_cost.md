---
description: Save a pasted /cost output as a sidecar for the current (or a given) Claude Code session.
argument-hint: "<paste of /cost output>"
allowed-tools: mcp__plugin_aibastion_aibaclaudeprompts__save_cost
---

Everything after this command, if any, is a pasted `/cost` output: $ARGUMENTS

- If that's empty, ask the user to run `/cost` in the session they mean and paste the raw output back to you -- do NOT fabricate a total or reuse an old saved figure. If neither `/aibastion:check_saved_cost` nor `/aibastion:check_checkpoint_cost` has a trustworthy number, that's exactly the situation this command exists to fix, not a reason to guess.
- Once you have a fresh `/cost` paste, call `save_cost` with `cost_text` set to that raw text.
- Only pass `segment_reset=true` if the user tells you this session was resumed since the last save (a fresh Claude Code process can hide a reset behind an ascending cost). The tool auto-detects most restarts on its own.
- Only pass `allow_duplicate_total=true` if the user explicitly confirms spend genuinely hasn't changed since the last save -- the tool refuses an exact-duplicate total by default because that's normally a sign of a stale/fabricated paste, not real data.
- If a project or session was mentioned by name, pass it as `project`/`session_id`; otherwise let it resolve to the current session.

Report back the saved total and session name once it succeeds.
