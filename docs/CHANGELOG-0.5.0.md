# Changelog — 0.5.0

## Header link to aibastion.com

The top header now carries a persistent link out to the project's home
site, visible on every screen (Projects / Sessions / Detail).

### What changed

- **New `aibastion.com ↗` button in the header's right slot** (`App.tsx`).
  It uses the existing `Button` component (`primary` variant) and opens
  `https://www.aibastion.com` via React Native's `Linking.openURL`, so it
  works the same on web and native. It sits alongside the version label,
  health dot, and theme toggle in `styles.headerRight`.

## More robust multi-arch Docker deploy

The `docker_hub_deploy.py` buildx setup was rewritten so a multi-arch
`--push` doesn't silently fail against a stale builder.

### What changed

- **The buildx builder is now dropped and recreated every run, pinned to
  the active docker context.** `buildx inspect` exits 0 even when a
  builder's node endpoint is dead (the classic "builder bound to a
  now-gone Docker Desktop socket" failure), so health-probing it was
  unreliable. `ensure_buildx_builder` now reads `docker context show`
  (`current_docker_context`), removes any existing `aibaclaudeprompts`
  builder, and recreates it with the `docker-container` driver
  `--bootstrap`-ed against that context. Costs a few seconds per deploy
  but guarantees the builder points at the live daemon.
- **The build step now passes `--builder` explicitly** so the
  `docker buildx build` invocation always uses the freshly created
  multi-arch builder rather than whatever happens to be selected.
- **New `deploy-docker` skill** (`.claude/skills/deploy-docker/`) wrapping
  this flow with its QEMU/binfmt and credential-helper gotchas documented.

### Notes

- Version bumped consistently across all canonical locations
  (`.env`, `frontend/package.json`, `frontend/app.json`, the backend
  `APP_VERSION` default, and the README Docker-tag pin).
