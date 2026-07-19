# aibaclaudeprompts

A web UI (Expo + React Native Web) over the four Claude-session helper
scripts in `utils/`. One place to track **prompts, cost, and context** for
every Claude Code session under `~/.claude/projects/`.

The four scripts in `utils/` do all the parsing:

- `claude_find_sesion_id.py` — browse projects + sessions, save / list prompts
- `claude_save_prompt_costs.py` — capture `/cost` paste, parse total
- `claude_save_prompt_context.py` — capture `/context` paste, parse usage
- `claude_session_propmts_and_cost_and_context.py` — combined JSON view

The frontend talks to a small FastAPI backend that imports those scripts
as modules — no logic is duplicated.

## Three ways to run it

| # | How                                   | You get the UI at         | Best for                          |
| - | ------------------------------------- | ------------------------- | --------------------------------- |
| 1 | **Docker image from Docker Hub**      | <http://localhost:8765>   | just use it — no clone, no build   |
| 2 | **Docker, built locally**             | <http://localhost:8765>   | running your own build             |
| 3 | **Locally, from source**              | <http://localhost:8081>   | development / no Docker            |

Jump to: [1 — Docker Hub](#1--run-with-docker-from-docker-hub) ·
[2 — Docker (local build)](#2--run-with-docker-local-build) ·
[3 — Local](#3--run-locally-from-source).

## Layout

```
aibaclaudeprompts/
  utils/          the four claude_*.py scripts (imported by the backend)
  backend/        FastAPI app (uvicorn)              — port 8765
  frontend/       Expo + React Native Web            — port 8081 (dev only)
```

The app you actually use is served on **8765**: the Docker image (and any
run with `AIBACLAUDEPROMPTS_FRONTEND_DIST` set) builds the frontend into a
static bundle and the backend serves it on the same port. Port **8081** is
only the Expo hot-reload dev server (`npm run web`), used when developing
the frontend from source — it is not part of running the app.

`backend/app.py` resolves `utils/` relative to itself.

## What you can do in the UI

1. **Projects screen** — list of `~/.claude/projects/*` with a filter box.
2. **Sessions screen** — sessions inside a project, with the
   `claude --resume <id>` command pre-rendered for copy-paste.
3. **Session detail** — five tabs:
   - **Overview** — prompt count, total cost, context window at a glance,
     plus the raw `/context` breakdown if captured.
   - **Prompts** — extracted user prompts. **Save prompts to .txt**
     writes `<name>_<timestamp>.txt` next to the session's `.jsonl`.
   - **Cost** — paste `/cost` output, parse `Total cost: $X.XX`, save sidecar.
   - **Context** — paste `/context` output, parse the `used/total (%)` line,
     save sidecar.
   - **Export** — combined JSON (same shape as
     `claude_session_propmts_and_cost_and_context.py`), one-click copy.

Sidecar files saved by the UI are interchangeable with the existing TUI
scripts in `utils/` — they live in the same place with the same filename
pattern.

## API

| Method | Path                                     | Notes                                            |
| ------ | ---------------------------------------- | ------------------------------------------------ |
| GET    | `/health`                                | basic ping + projects-dir info                   |
| GET    | `/projects`                              | list project folders                             |
| GET    | `/projects/{name}/sessions`              | sessions in a project                            |
| GET    | `/sessions/{id}`                         | one session                                      |
| GET    | `/sessions/{id}/prompts`                 | prompts + saved sidecars                         |
| POST   | `/sessions/{id}/prompts/save`            | save prompts to .txt                             |
| GET    | `/sessions/{id}/cost`                    | latest /cost + parsed total                      |
| POST   | `/sessions/{id}/cost/save`               | body `{text}` — paste /cost output               |
| GET    | `/sessions/{id}/context`                 | latest /context + parsed usage                   |
| POST   | `/sessions/{id}/context/save`            | body `{text}` — paste /context                   |
| GET    | `/sessions/{id}/combined`                | prompts + total + context                        |
| GET    | `/files/read?path=`                      | read a saved sidecar (sandboxed)                 |
| *MCP*  | `/mcp/mcp`                                | 8 tools — see [`MCP.md`](MCP.md)                 |

## MCP server (local-only)

Claude Code itself (or any MCP client) can check your session cost,
context, or subscription usage, or save a `/cost` paste, in plain
language — no web UI needed. It's **local-only for now**: run the
backend on the same machine as Claude Code (below), then:

```sh
claude mcp add --transport http --scope user aibaclaudeprompts http://localhost:8765/mcp/mcp
```

Then just ask, e.g. *"what's my current session cost?"* or *"save my
/cost for this session."*

**Full guide — local-only rationale, live-cost statusline setup for
macOS/Linux/Windows, all 8 tools, troubleshooting: see
[`MCP.md`](MCP.md).**

## 1 — Run with Docker (from Docker Hub)

No clone, no build. Pulls a prebuilt image and starts it; UI on 8765:

```sh
docker run --rm -p 8765:8765 \
  -v ~/.claude/projects:/data/.claude/projects \
  -v ~/.claude.json:/data/.claude.json:ro \
  --name aibaclaudeprompts \
  aibastion/aibaclaudeprompts:latest
```

The second mount (`~/.claude.json`, read-only) is optional — everything
works without it. See [`MCP.md`](MCP.md) for why MCP itself is
documented as a **local-run-only** feature for now, not a Docker one.

Image page: <https://hub.docker.com/r/aibastion/aibaclaudeprompts>.
Pin to a specific release with `:0.8.0` instead of `:latest`. Then open
<http://localhost:8765>.

The same bind-mount, OS-specific quoting, stop, and Linux file-ownership
notes from [option 2](#2--run-with-docker-local-build) apply here too.

## 2 — Run with Docker (local build)

Builds a single image that serves the API **and** the frontend on the same
port (8765) — no separate 8081 server. Works the same on Windows, macOS,
and Linux.

### Build

```sh
docker build -t aibaclaudeprompts .
```

### Run

The container reads/writes the host's `~/.claude/projects/` directory via
a bind mount. The second mount (`~/.claude.json`, read-only) is optional
and only relevant if you're experimenting with MCP against this
container — see [`MCP.md`](MCP.md) for why local (option 3) is the
documented way to run MCP for now.
Pick the lines matching your OS:

**macOS / Linux:**

```sh
docker run --rm -p 8765:8765 \
  -v ~/.claude/projects:/data/.claude/projects \
  -v ~/.claude.json:/data/.claude.json:ro \
  --name aibaclaudeprompts \
  aibaclaudeprompts
```

**Windows PowerShell:**

```powershell
docker run --rm -p 8765:8765 `
  -v "${env:USERPROFILE}\.claude\projects:/data/.claude/projects" `
  -v "${env:USERPROFILE}\.claude.json:/data/.claude.json:ro" `
  aibaclaudeprompts
```

**Windows CMD:**

```cmd
docker run --rm -p 8765:8765 ^
  -v "%USERPROFILE%\.claude\projects:/data/.claude/projects" ^
  -v "%USERPROFILE%\.claude.json:/data/.claude.json:ro" ^
  aibaclaudeprompts
```

Then open <http://localhost:8765>.

### Stop the container

```sh
docker stop aibaclaudeprompts
```

Because the `docker run` examples above use `--rm`, stopping also
removes the container — no separate `docker rm` needed.

> On Linux, sidecar `.txt` files saved through the UI will be owned by
> root unless you add `--user $(id -u):$(id -g)` to the run command.

## 3 — Run locally (from source)

No Docker. Run the backend and the frontend dev server in two terminals;
the **UI lives on 8081**, the API on 8765.

**Backend** (port 8765):

```sh
cd aibaclaudeprompts/backend
python3 -m venv .venv          # only first time
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app:app --port 8765 --reload
```

`http://127.0.0.1:8765/docs` has the auto-generated API docs. The backend
reads / writes inside `~/.claude/projects/` only; `/files/read` is
sandboxed to that directory.

**Frontend** (port 8081, second terminal):

```sh
cd aibaclaudeprompts/frontend
npm install                    # only first time
npm run web                    # opens http://localhost:8081
```

Open <http://localhost:8081>. The Expo dev server hot-reloads and talks to
the backend on 8765. To point at a non-default backend, set
`EXPO_PUBLIC_API_BASE`:

```sh
EXPO_PUBLIC_API_BASE=http://127.0.0.1:9000 npm run web
```
