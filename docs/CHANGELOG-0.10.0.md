# Changelog — 0.10.0

## The `aibastion` plugin: `/aibastion:*` slash commands for MCP

Every MCP tool from 0.9.0 now also exists as a slash command, 1:1 by
name — `/aibastion:check_saved_cost`, `/aibastion:check_checkpoint_cost`,
`/aibastion:check_total_cost`, `/aibastion:save_cost`,
`/aibastion:list_projects`, `/aibastion:list_sessions`,
`/aibastion:check_context`, `/aibastion:check_subscription_usage`.

- **A real Claude Code plugin, not loose command files.** Plain files in
  `~/.claude/commands/` are never namespaced — the command name is just
  the filename, with no way to force a colon prefix. Getting a
  guaranteed `aibastion:` prefix on every command requires a plugin,
  where the plugin's own `name` field *is* the namespace. Lives in the
  new `aibastion-plugin/` directory (`.claude-plugin/plugin.json`,
  `commands/*.md`, its own `.mcp.json`).
- **Installing the plugin also registers the MCP server** — its bundled
  `.mcp.json` points at `http://localhost:8765/mcp/mcp`, so the manual
  `claude mcp add` step from 0.9.0 becomes optional (though harmless to
  also run — see MCP.md for the note on ending up with the server
  registered twice).
- **Two install paths**, documented in `MCP.md`'s new "Custom commands"
  section and `README.md`: a plain `cp -r aibaclaudeprompts/aibastion-plugin
  ~/.claude/skills/aibastion` for anyone with the repo already cloned
  (loads as a personal-scope `aibastion@skills-dir` plugin, no
  marketplace needed), or `claude plugin marketplace add
  https://gitlab.com/aibastion/aibaclaudeprompts.git` + `claude plugin
  install aibastion@aibaclaudeprompts` for anyone who only runs the
  Docker image. The new repo-root `.claude-plugin/marketplace.json`
  points at the `aibastion-plugin/` subdirectory rather than the repo
  root, so a marketplace install doesn't drag the whole app into
  Claude Code's plugin cache.
- **Command bodies stay honest about ambiguity and staleness** — each
  one mirrors the underlying tool's own guidance (e.g. `save_cost`'s
  command refuses to let Claude fabricate a cost figure from a stale
  capture; the ambiguous-session guidance is repeated per command
  rather than assumed).

## Notes

- Version bumped consistently across all canonical locations (`.env`,
  `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin).
