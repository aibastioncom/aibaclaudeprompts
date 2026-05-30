---
name: upgrade-version
description: >-
  Release-version bump for the aibaclaudeprompts repo. Use when the user
  says "upgrade version", "bump version", "release X.Y.Z", or similar and
  provides a target version number (e.g. 0.4.0). Bumps the version in every
  canonical location, writes the per-release changelog, and verifies the build.
---

# Upgrade version

Perform a coordinated version bump for this repo. The user gives a target
version `X.Y.Z` (semver, no leading `v`). If they don't, ask for it.

## 1. Bump the version in ALL canonical locations

These must stay in sync — historically `app.json` and the backend lagged
`package.json` and drifted. Update every one to `X.Y.Z`:

| File | What to change |
|------|----------------|
| `.env` (gitignored — **the authoritative runtime/deploy source**) | both `VERSION=X.Y.Z` and `EXPO_PUBLIC_VERSION=X.Y.Z` |
| `frontend/package.json` | the top-level `"version"` field |
| `frontend/app.json` | `expo.version` |
| `backend/app.py` | the `APP_VERSION = os.environ.get("VERSION", "...")` default |
| `README.md` | the Docker-tag pin line: `` Pin to a specific release with `:X.Y.Z` `` |

Notes:
- **`.env` is easy to miss because it's gitignored**, yet it's what
  `docker_hub_deploy.py` reads for the image tag and what the backend
  reads at runtime (`APP_VERSION = os.environ.get("VERSION", ...)`). It
  contains the Docker Hub token — edit only the two version lines; never
  echo the file's contents. If `.env` is absent (e.g. a fresh checkout),
  skip it and say so.
- The displayed frontend version reads from `frontend/package.json` via
  `frontend/src/api.ts` (`VERSION`), so package.json is the display source
  of truth — but bump the others too so the backend `/` endpoint and the
  Expo native build report the same number.
- Do NOT touch `frontend/package-lock.json` (its root `"version": "1.0.0"`
  is the npm package identity, not the release version — leave as-is, matching
  existing convention).

Confirm coverage afterward:
`grep -rn "<previous-version>" README.md frontend/package.json frontend/app.json backend/app.py`
should return nothing.

## 2. Write the changelog

Create `docs/CHANGELOG-X.Y.Z.md`. Match the style of the existing files in
`docs/` (e.g. `docs/CHANGELOG-0.3.0.md`):

- `# Changelog — X.Y.Z` title.
- A short `##` section per theme describing what changed and why, in prose
  + bullets. Reference concrete symbols/files (e.g. `_enrich_with_cumulative`,
  `/sessions/{sid}/cost`) the way prior changelogs do.
- Base the content on the actual changes since the last release — derive them
  from `git log <last-release-tag-or-commit>..HEAD` and `git diff`, plus any
  uncommitted working-tree changes. Ask the user if the intended highlights
  are unclear.

## 3. Verify

- `cd frontend && npx tsc --noEmit` — must exit 0.
- `backend/.venv/bin/python -c "import sys; sys.path.insert(0,'utils'); \
  import importlib.util; s=importlib.util.spec_from_file_location('app','backend/app.py'); \
  m=importlib.util.module_from_spec(s); s.loader.exec_module(m); print(m.APP_VERSION)"`
  — prints the new version and imports clean.

## 4. Do NOT commit or tag unless asked

Leave the changes in the working tree and summarize what was bumped. The
user drives commits/tags/release flow themselves (the repo uses a
git-flow-style "Finish Release-..." merge history). Only commit, tag, or
push if the user explicitly asks.
