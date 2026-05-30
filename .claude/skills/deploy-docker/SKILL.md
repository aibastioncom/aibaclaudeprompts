---
name: deploy-docker
description: >-
  Build and push the aibaclaudeprompts multi-arch image to Docker Hub via
  docker_hub_deploy.py. Use when the user says "deploy to docker", "deploy
  to docker hub", "push the image", "publish the release", or similar.
  Handles the QEMU/binfmt and credential-helper gotchas, then verifies the
  push.
---

# Deploy to Docker Hub

Build and push `aibastion/aibaclaudeprompts` (both `:<version>` and
`:latest`, for `linux/amd64` + `linux/arm64`) using the repo's deploy
script. The full runbook is `DOCKER.md` (gitignored, internal) — this
skill automates its "Publish a new version" path.

## 0. Preconditions — check before building

- **`.env` exists** at the repo root with `DOCKERHUB_USERNAME` and
  `DOCKERHUB_TOKEN`. It's gitignored. **Never echo its contents** — the
  token is secret. If it's missing, stop and tell the user to fill it in
  per `DOCKER.md` §1.
- **The image tag comes from `.env`'s `VERSION`** (falling back to the
  script's `DEFAULT_VERSION`). If the user wants a different tag, pass
  `--version X.Y.Z`. If they're cutting a release, run the
  `upgrade-version` skill FIRST so every version site (incl. `.env`) is
  in sync, then deploy.
- **Confirm the target** with the user before pushing — this publishes a
  public image and moves `:latest`. Pushing is outward-facing and hard to
  reverse, so get an explicit go-ahead unless they already said "deploy".

## 1. Dry run first

Show exactly what will run without doing anything:

```sh
python3 docker_hub_deploy.py --dry-run
```

Report the tags and platforms back to the user, then proceed to the real
deploy.

## 2. Deploy

```sh
python3 docker_hub_deploy.py
```

This reads `.env`, ensures the `aibapromptsbuilder` buildx builder
exists, logs in via `--password-stdin` (token never on argv), then builds
and pushes both tags. It is long-running (multi-arch build) — run it with
a generous timeout, or in the background and monitor it.

## 3. If it fails — known issues (from `DOCKER.md`)

**A) `exec /bin/sh: exec format error` on the `linux/arm64` stage**
(usually at the first `RUN`, e.g. `pip install`). The QEMU emulators that
let an `amd64` host run `arm64` binaries aren't registered with the
kernel's `binfmt_misc`. This registration is **not persistent** — it's
lost on reboot / Docker Desktop restart, so a deploy that worked last
release can fail now with no code change.

Fix — needs `--privileged`, so the **user** must run it (suggest they
type it with the `!` prefix so the output lands in the session):

```sh
docker run --privileged --rm tonistiigi/binfmt --install all
```

Verify, then re-deploy:

```sh
docker buildx inspect aibapromptsbuilder | grep -i platform   # expect amd64 AND arm64
python3 docker_hub_deploy.py
```

Quick escape hatch if they only need amd64 right now (do NOT publish a
release this way — arm64 users would get no image):
`python3 docker_hub_deploy.py --platform linux/amd64`.

**B) `error saving credentials: ... pass not initialized`** at the login
step. Docker's credential helper (`credsStore: desktop` → `pass`) isn't
set up. Fix per `DOCKER.md` §5: back up `~/.docker/config.json`, remove
the `credsStore` key, re-run. Acceptable because the token is rotated
after each release.

## 4. Verify the push

After it succeeds:

- Confirm the script's final output lists both `:<version>` and `:latest`.
- Tell the user to check
  <https://hub.docker.com/r/aibastion/aibaclaudeprompts/tags> — both tags
  should show two architectures (`linux/amd64`, `linux/arm64`).
- Optionally update the release-history table in `DOCKER.md` §9 (date +
  version + note) — ask the user first, since `DOCKER.md` is internal.

## 5. Do NOT commit or tag

The deploy publishes an image; it doesn't touch git. Don't commit, tag,
or push to the repo unless the user explicitly asks.
