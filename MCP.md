# MCP server

The backend also mounts an MCP server, so Claude Code itself (or any other
MCP client) can check cost/context/usage or save a `/cost` paste **without
going through the web UI** — useful for asking Claude Code things like
"what's my current session cost?" or "save my /cost for this session" in
plain language, in any project, without switching to a browser.

This feature is **local-machine-only, for now** — see why below — and
that's a deliberate simplification, not a missing feature: point 1 of the
setup is always "run the backend on the same machine you run Claude Code
on."

See [`README.md`](README.md) for the quick-start version of this page.

## Why it has to run on your machine

Every MCP tool here reads files that only make sense on the machine
actually running Claude Code: `~/.claude/projects/*.jsonl` (sessions),
`~/.claude.json` (Claude Code's own cost checkpoint), and
`~/.claude/statusline-cost/*.json` (the live-cost side effect described
below). A backend running on a remote server or someone else's machine
would have none of these — it would either error or, worse, silently
report another machine's data. So for now, run the backend locally
(**[option 3](README.md#3--run-locally-from-source)** in the README) and
point Claude Code's MCP client at `http://localhost:8765`.

Docker (README options 1/2) isn't the documented path for MCP yet: it
already bind-mounts `~/.claude/projects` and `~/.claude.json`, so most
tools would work, but `check_checkpoint_cost`'s `live_cost` field — the
freshest and most useful of the automatic cost signals — needs
`~/.claude/statusline-cost/` too, and that mount (host-written while the
statusline script runs *outside* the container, read from *inside* it)
isn't part of the documented Docker setup or tested yet. Local is the
one fully-supported path for now.

## "cost" vs "usage" — two different things

- **cost** tools (`check_saved_cost`, `check_checkpoint_cost`,
  `check_total_cost`, `save_cost`) are about **dollars spent**.
- **usage** tools (`check_subscription_usage`) are about **subscription
  plan quota %** (the session/week limit on a Claude subscription) — a
  completely different number, kept under a separate name on purpose so
  the two are never confused.

## First-time setup

**1. Start the backend locally** (skip if it's already running):

```sh
cd aibaclaudeprompts/backend
python3 -m venv .venv          # only first time
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app:app --port 8765 --reload
```

`uvicorn` without `--host` binds to `127.0.0.1` only — the backend (and
the MCP server mounted on it) is reachable from this machine alone, which
is what "local-only" means in practice.

**2. Register it with Claude Code** (one-time, from any terminal — it
doesn't have to be inside this repo):

```sh
claude mcp add --transport http --scope user aibaclaudeprompts http://localhost:8765/mcp/mcp
```

`--scope user` makes it available in every project you open Claude Code
in, not just whichever repo you happened to run the command from — fitting
since these tools answer "what's my cost/usage right now," a question
that isn't specific to one project. Verify it registered:

```sh
claude mcp list
```

**3. (Recommended) Wire up live cost via the statusline.** Without this
step, `check_checkpoint_cost`'s `live_cost` field will always be `null`
and you'll only get Claude Code's end-of-session checkpoint
(`recorded_checkpoint`, which can lag a still-running session by a
while) or the last manually-saved `/cost` paste (`check_saved_cost`).
This repo ships a status line script that, as a side effect of drawing
Claude Code's status line, also writes the live session cost to
`~/.claude/statusline-cost/<session_id>.json` — the only place that
number ever lands on disk before a session ends. Pick your OS:

**macOS / Linux:**

```sh
cp aibaclaudeprompts/scripts/statusline-command.sh ~/.claude/statusline-command.sh
chmod +x ~/.claude/statusline-command.sh
```

Then in `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "bash ~/.claude/statusline-command.sh" }
```

Requires `jq` (`brew install jq` on macOS; usually preinstalled on Linux,
otherwise your distro's package manager).

**Windows (PowerShell 7 / `pwsh`):**

```powershell
Copy-Item aibaclaudeprompts\scripts\statusline-command.ps1 "$HOME\.claude\statusline-command.ps1"
```

Then in `%USERPROFILE%\.claude\settings.json`:

```json
"statusLine": {
  "type": "command",
  "command": "pwsh -NoProfile -File \"C:\\Users\\<you>\\.claude\\statusline-command.ps1\""
}
```

(Substitute your actual username, or use `%USERPROFILE%` if your shell
expands it — Claude Code runs this command as-is, so an unexpanded
environment variable will fail.) If you don't have PowerShell 7,
install it from `winget install Microsoft.PowerShell`.

Either script only takes effect on the **next** status line render (send
one more message in an existing session, or start a new one) — it won't
retroactively update a session already mid-response. Full field-by-field
reference: [`STATUSLINE_NOTES.md`](STATUSLINE_NOTES.md).

**4. Try it.** Open Claude Code in any project and just ask, in plain
language — no need to know any IDs:

- *"What's my current session cost?"* → Claude Code calls
  `check_checkpoint_cost` (and/or `check_saved_cost`) for you.
- *"Save my /cost for this session"* → run `/cost`, paste the output when
  asked, and Claude Code calls `save_cost` with it.
- *"List my Claude Code projects"* / *"What sessions do I have in
  <project>?"* → `list_projects` / `list_sessions`.
- *"What's my total spend on this project?"* → `check_total_cost`.
- *"How much of my context window am I using?"* / *"What's my
  subscription quota usage?"* → `check_context` / `check_subscription_usage`
  (both need at least one prior `/context` or `/usage` paste saved,
  either via this MCP server or the web UI).

If the very first call to any tool fails outright, double check step 1
(backend actually running) and step 2 (`claude mcp list` shows it) before
anything else.

## Tool reference

- **`check_saved_cost(project?, session_id?)`** — consolidated $ cost from
  saved sidecars: `consolidated_cost` (API-mode `/cost` saves),
  `subscription_cost` (notional $ from Subscription-mode `/usage` saves)
  and `combined_cost` (their sum — the "spend" figure the UI shows).
  Reflects the last manual paste, not live spend.
- **`check_checkpoint_cost(project?, session_id?)`** — two automatic
  sources for that session, freshest first: `live_cost` (see step 3
  above); and `recorded_checkpoint`, the value Claude Code itself
  checkpointed to `~/.claude.json`, which only updates on session
  end/backgrounding and can lag a still-running session. Either can be
  `null` (e.g. no statusline script configured yet, or no checkpoint yet).
- **`check_total_cost(project?, session_id?)`** — the **"total cost"**
  counterpart to `check_saved_cost`/`check_checkpoint_cost`'s
  **"current cost"**: the sum across every session in one project
  (same segment-summed accounting as `list_projects`), instead of one
  session's figure.
- **`save_cost(cost_text, project?, session_id?, segment_reset?)`** —
  saves a pasted `/cost` output as a sidecar, same as the UI's "Save
  /cost" box. Refuses to save a total identical to the last saved one
  (a stale-reuse guard) unless `segment_reset` or `allow_duplicate_total`
  is set.
- **`list_projects()`** — every project on this machine.
- **`list_sessions(project?)`** — sessions for one project, or (if
  omitted) the 50 most recently modified sessions across every project.
- **`check_context(project?, session_id?)`** — context-window token
  usage % from saved `/context` pastes.
- **`check_subscription_usage(project?, session_id?)`** — subscription
  5-hour/7-day quota %: `live_quota` automatically from the statusline's
  `rate_limits` (subscribers only, needs the current statusline script),
  plus `latest_usage` from the latest saved `/usage` paste.
- **`save_subscription_usage(usage_text?, project?, session_id?, segment_reset?, allow_duplicate_total?)`**
  — the Subscription-side `save_cost`: saves a subscriber's `/usage`
  paste as a `_usage_` sidecar (notional $ + quota %), same as the UI's
  Spend tab in Subscription mode. With no `usage_text` it synthesizes the
  capture from the statusline's live cost + `rate_limits`. Same
  duplicate-total guard as `save_cost`.

> In current Claude Code, `/cost` (and `/stats`) are aliases of `/usage` —
> one screen. API users see the session cost block; subscribers see the
> same block plus plan-quota bars. The parsers accept both the older
> `Total cost:` and the current `Estimated cost:` label.

All `check_*`/`save_cost` tools default to the most recently modified
session (optionally narrowed to one `project`, the directory name from
`GET /projects` or `list_projects`) when `session_id` is omitted, so
"check my current cost" works without knowing any IDs — unless two
sessions were modified within the last ~30s of each other, in which case
the call raises asking for an explicit `session_id`/`project` rather than
guessing which one is "current."

## Custom commands (the `aibastion` plugin)

The tools above are wrapped as `/aibastion:<name>` slash commands, so you
don't have to phrase a request in plain language for Claude Code to find
the right tool; each command's `argument-hint` shows what it takes. The
cost commands are named by **billing mode × action** (save/read) rather
than 1:1 by tool, because "which of the cost tools do I want" was the
confusing part — each one calls whichever tools that cell needs (see the
"Track your costs" table in `README.md`). This is
a real **Claude Code plugin**, not a
folder of loose command files: plain files in `~/.claude/commands/` are
never namespaced (a file named `check_saved_cost.md` there is just
`/check_saved_cost`, with no way to force a prefix), so getting a
guaranteed `aibastion:` prefix on every command requires shipping it as
a plugin, where the plugin's own `name` field *is* the namespace.

**API billing ($):**

| Command                    | Calls tool(s)                |
| -------------------------- | ---------------------------- |
| `/aibastion:api_save`      | `save_cost` (paste `/cost`, or no argument to auto-save via `check_checkpoint_cost`) |
| `/aibastion:api_read`      | `check_checkpoint_cost` (live) + `check_saved_cost` (saved total) |

**Subscription (quota % + notional $):**

| Command                          | Calls tool(s)                |
| -------------------------------- | ---------------------------- |
| `/aibastion:subscription_save`   | `save_subscription_usage` (paste `/usage`, or no argument to auto-save from the live statusline quota) |
| `/aibastion:subscription_read`   | `check_subscription_usage` (quota %) + `check_saved_cost` (`subscription_cost`) |

**Project total:**

| Command                          | Calls tool                   |
| -------------------------------- | ---------------------------- |
| `/aibastion:check_total_cost`    | `check_total_cost`           |

**Context:**

| Command                             | Same as tool                |
| ------------------------------------ | ---------------------------- |
| `/aibastion:check_context`           | `check_context`                |

**Listing:**

| Command                             | Same as tool                |
| ------------------------------------ | ---------------------------- |
| `/aibastion:list_projects`           | `list_projects`               |
| `/aibastion:list_sessions`           | `list_sessions`               |

The plugin's files live in [`aibastion-plugin/`](aibastion-plugin/):
`.claude-plugin/plugin.json` (the manifest — `name: "aibastion"` is what
makes the namespace `aibastion:`), `commands/*.md` (one file per
command above), and its own `.mcp.json` registering the `aibaclaudeprompts`
server at `http://localhost:8765/mcp/mcp`. Installing the plugin
therefore also registers the MCP server — step 2 above becomes optional
once you've installed it.

**Install, if you already have this repo cloned locally** (true for
everyone using [option 3](README.md#3--run-locally-from-source), since
MCP itself only works against a locally-run backend anyway):

```sh
# macOS / Linux (run from the folder containing your clone)
rm -rf ~/.claude/skills/aibastion          # drop an older copy, if any
mkdir -p ~/.claude/skills
ln -s "$PWD/aibaclaudeprompts/aibastion-plugin" ~/.claude/skills/aibastion
```

```powershell
# Windows (PowerShell; a junction needs no admin rights)
Remove-Item -Recurse -Force "$HOME\.claude\skills\aibastion" -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Out-Null
New-Item -ItemType Junction -Path "$HOME\.claude\skills\aibastion" -Target "$PWD\aibaclaudeprompts\aibastion-plugin"
```

This loads on the next Claude Code session (or run `/reload-plugins`
now) as a personal-scope plugin named `aibastion@skills-dir` — no
marketplace, no install step, no per-project trust prompt for its
bundled MCP server (that trust gate only applies to project-scoped
plugins). It's a link, not a copy, so a `git pull` that changes the
commands takes effect after a restart or `/reload-plugins` — no
re-install (`claude plugin list` shows it as loaded; `claude plugin
details aibastion@skills-dir` shows its component inventory, which
should list `api_read`, `api_save`, `subscription_read`,
`subscription_save`, …).

Earlier versions of this doc said `cp -r aibastion-plugin
~/.claude/skills/aibastion`. That copy goes stale on every pull, and
re-running the `cp` onto an existing folder nests a second copy inside
it rather than replacing it — which is why an old install keeps showing
the pre-rename commands (`/aibastion:check_saved_cost`,
`/aibastion:save_cost`, …). The `rm -rf` line above clears it.

**Install without a local clone** (e.g. you only run the Docker image
and never checked this repo out):

```sh
claude plugin marketplace add https://github.com/aibastioncom/aibaclaudeprompts.git
claude plugin install aibastion@aibaclaudeprompts
```

This clones the repo into Claude Code's own plugin cache to read
[`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json) at
the repo root, which points at the `aibastion-plugin/` subdirectory —
only that subdirectory (not the whole app) gets copied into the actual
plugin install location. That copy doesn't follow the repo on its own —
to pick up new or renamed commands:

```sh
claude plugin marketplace update aibaclaudeprompts
claude plugin update aibastion@aibaclaudeprompts
```

then restart Claude Code.

**If you already ran the manual `claude mcp add` command from step 2**
before installing the plugin, you now have the `aibaclaudeprompts`
server registered twice (once by hand, once by the plugin) — harmless,
but redundant. Drop the manual one:

```sh
claude mcp remove aibaclaudeprompts --scope user
```

## Troubleshooting

- **A tool call errors with "ambiguous session".** Two Claude Code
  sessions were touched within ~30 seconds of each other and the server
  refuses to guess which one is "current" — pass an explicit
  `session_id` (get one from `list_sessions`) or `project`.
- **`live_cost` is always `null`.** The statusline script (step 3) isn't
  installed, isn't wired up in `settings.json`, or hasn't fired yet for
  this session (it only writes after the *first* assistant response in a
  session). Check with the manual test in `STATUSLINE_NOTES.md`.
- **`recorded_checkpoint` is always `null`.** Claude Code only
  checkpoints `~/.claude.json` on session end/backgrounding — a session
  that's still actively running and has never been backgrounded won't
  have one yet. This is expected, not a bug.
- **Claude Code can't reach the server at all.** Confirm the backend is
  actually running (`curl http://localhost:8765/health`) and that
  `claude mcp list` shows `aibaclaudeprompts` pointing at
  `http://localhost:8765/mcp/mcp` (note: `/mcp/mcp`, not `/mcp`).
- **`/aibastion:*` commands don't show up.** Confirm `claude plugin list`
  shows `aibastion@skills-dir` (or `aibastion@aibaclaudeprompts` if you
  installed via the marketplace) with `Status: ✔ loaded`, then run
  `/reload-plugins` or start a new session — plugin components (other
  than a skill's own `SKILL.md`/command body) only pick up changes on
  reload, not live.
- **Only the old command names show up** (`/aibastion:check_saved_cost`,
  `/aibastion:save_cost`, … instead of `/aibastion:api_read` etc.). Your
  plugin is a stale copy: either a `cp -r` into `~/.claude/skills/aibastion`
  from before the rename (re-link it as shown above) or an outdated
  marketplace install (`claude plugin marketplace update aibaclaudeprompts`
  then `claude plugin update aibastion@aibaclaudeprompts`). Check with
  `claude plugin details aibastion@skills-dir` (or `@aibaclaudeprompts`).
