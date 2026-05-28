# Changelog — 0.2.0

## Cost segment reset

This release fixes cost rollups for sessions that span more than one
continuous Claude Code run, and adds a way to handle resets that the
software can't detect on its own.

### What changed

- **Continuous sessions no longer double-count.** `/cost` reports a
  *cumulative* total for a continuous session, so a session's
  consolidated cost is now computed as a **delta within a segment** —
  each capture contributes only its increase over the previous capture
  (`raw - prev_raw`) — rather than naively summing every capture. The
  result equals the sum of each continuous segment's final value.

- **Auto-detected resets.** When `/cost` *drops* versus the previous
  capture (a fresh Claude process restarted the counter near zero), the
  capture is treated as the start of a new segment and contributes its
  full raw value (`segment_reset`).

- **Manual "Segment: reset" marker.** A reset is only auto-detectable
  when `/cost` drops. On resume the counter restarts at ~0 but the next
  capture can read *higher* than the last — a reset hidden behind an
  ascending cost. You can now mark such a capture as a fresh segment via
  a **checkbox next to "Save /cost"** in the UI. It writes a
  `Segment: reset` header line into the cost sidecar, which the backend
  reads back and treats as full-raw (`forced_reset`).

- **Resume hint.** To help you notice when to tick that box, the
  session cost view surfaces `resumed_since_latest` — it scans the
  `.jsonl` for the synthetic resume line Claude Code injects on resume
  (an `assistant` message with `model == "<synthetic>"`) after the
  latest capture. This only *hints*; it never changes the math on its
  own.

### Notes

- All cost rollups flow through a single source of truth,
  `_enrich_with_cumulative`, which feeds captures in chronological
  order (sorted by the `..._cost_YYYYMMDD_HHMMSS.txt` filename) — the
  delta rule relies on that ordering.
