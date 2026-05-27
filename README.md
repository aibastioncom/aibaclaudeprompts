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

## Layout

```
aibaclaudeprompts/
  utils/          the four claude_*.py scripts (imported by the backend)
  backend/        FastAPI app (uvicorn)              — port 8765
  frontend/       Expo + React Native Web            — port 8081
```

`backend/app.py` resolves `utils/` relative to itself. To override, set
`AIBACLAUDEPROMPTS_UTILS_DIR=/path/to/utils` before launching uvicorn.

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

## Run with Docker — pull from Docker Hub

No clone, no build. Pulls a prebuilt image and starts it:

```sh
docker run --rm -p 8765:8765 \
  -v ~/.claude/projects:/data/.claude/projects \
  --name aibaclaudeprompts \
  aibastion/aibaclaudeprompts:latest
```

Image page: <https://hub.docker.com/r/aibastion/aibaclaudeprompts>.
Pin to a specific release with `:0.1.0` instead of `:latest`. Then open
<http://localhost:8765>.

## Run with Docker — local build

Builds a single image that serves the API and the frontend on the same
port. Works the same on Windows, macOS, and Linux.

### Build

```sh
docker build -t aibaclaudeprompts .
```

### Run

The container reads/writes the host's `~/.claude/projects/` directory via
a bind mount. Pick the line matching your OS:

**macOS / Linux:**

```sh
docker run --rm -p 8765:8765 \
  -v ~/.claude/projects:/data/.claude/projects \
  --name aibaclaudeprompts \
  aibaclaudeprompts
```

**Windows PowerShell:**

```powershell
docker run --rm -p 8765:8765 `
  -v "${env:USERPROFILE}\.claude\projects:/data/.claude/projects" `
  aibaclaudeprompts
```

**Windows CMD:**

```cmd
docker run --rm -p 8765:8765 ^
  -v "%USERPROFILE%\.claude\projects:/data/.claude/projects" ^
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

## Run the backend

```sh
cd aibaclaudeprompts/backend
python3 -m venv .venv          # only first time
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app:app --port 8765 --reload
```

Open `http://127.0.0.1:8765/docs` for the auto-generated API docs.

The backend reads / writes inside `~/.claude/projects/` only. The
`/files/read` endpoint is sandboxed to that directory.

## Run the frontend

```sh
cd aibaclaudeprompts/frontend
npm install                    # only first time
npm run web                    # opens http://localhost:8081
```

To point at a non-default backend URL, set `EXPO_PUBLIC_API_BASE`:

```sh
EXPO_PUBLIC_API_BASE=http://127.0.0.1:9000 npm run web
```
