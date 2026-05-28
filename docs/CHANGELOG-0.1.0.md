# Changelog — 0.1.0

Initial release.

## Overview

A web UI for tracking **prompts, cost, and context** of every Claude Code
session under `~/.claude/projects/`. Three pieces:

- **`utils/`** — the four `claude_*.py` scripts that do the real work
  (parsing prompts, capturing `/cost` and `/context` pastes, and the
  combined JSON view). All parsing logic lives here.
- **`backend/`** — a small FastAPI app (port 8765) that imports the
  `utils/` scripts as modules — no logic is duplicated — and exposes them
  over HTTP. Reads/writes are confined to `~/.claude/projects/`.
- **`frontend/`** — an Expo + React Native Web UI (Projects → Sessions →
  Session detail) that talks to the backend.

## Ways to run it

1. **Docker image from Docker Hub** — pull the prebuilt image, UI on 8765.
2. **Docker, built locally** — build the image yourself, UI on 8765.
3. **Locally, from source** — backend on 8765 + Expo dev server on 8081.

See the README for the exact commands.
