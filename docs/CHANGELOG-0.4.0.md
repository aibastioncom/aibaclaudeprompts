# Changelog — 0.4.0

## Removed the unreliable "session resume detected" hint

The cost view used to show a ⚠ banner — *"A session resume was detected
since your last capture…"* — to nudge you to tick the **"Fresh segment"**
checkbox when `/cost` may have restarted at $0. That detection was wrong
and fired on continuous sessions where no resume happened.

### What changed

- **Removed `resumed_since_latest` and its detection.** The backend's
  `_session_resumed_after` scanned the `.jsonl` for the synthetic
  `model == "<synthetic>"` line (introduced as a resume hint in 0.2.0).
  In practice Claude Code injects that line routinely *within* a single
  continuous session — after file-history snapshots and
  permission-mode/local-command events — so it had no reliable
  correlation to a fresh process. The hint, the
  `/sessions/{sid}/cost` response field, and the UI banner are gone.

- **The "Fresh segment" checkbox stays.** Marking a capture as a fresh
  segment (the `Segment: reset` sidecar header → `forced_reset`,
  counted full-raw) is now entirely the user's call. There is
  intentionally no auto-detection of a resume — Claude Code writes no
  explicit resume marker. Auto-detection of a `/cost` *drop*
  (`segment_reset`) is unaffected; the cost math is unchanged.

### Notes

- Version is now bumped consistently across all canonical locations
  (`frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin), correcting
  drift where the backend and `app.json` had lagged behind
  `package.json`.
