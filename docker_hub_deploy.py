#!/usr/bin/env python3
"""Build and push the aibaclaudeprompts image to Docker Hub.

Pushes to `aibastion/aibaclaudeprompts` (the username is read from
`DOCKERHUB_USERNAME` in `.env`). The token comes from `DOCKERHUB_TOKEN`
in the same file and is only piped to `docker login` over stdin — never
on argv or via an environment variable inherited by the build.

The version tag defaults to the `VERSION` value in `.env`, falling back
to `0.2.0`; `--version` on the CLI overrides both.

Usage:
    python docker_hub_deploy.py                  # use VERSION from .env
    python docker_hub_deploy.py --version 0.1.1  # override
    python docker_hub_deploy.py --dry-run
"""

from __future__ import annotations

import argparse
import shlex
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent
ENV_FILE = REPO_ROOT / ".env"
IMAGE_NAME = "aibaclaudeprompts"
BUILDER_NAME = "aibapromptsbuilder"
DEFAULT_PLATFORM = "linux/amd64,linux/arm64"
DEFAULT_VERSION = "0.2.0"


def parse_env_file(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    out: dict[str, str] = {}
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        out[key.strip()] = value
    return out


def die(message: str) -> "None":
    print(f"error: {message}", file=sys.stderr)
    sys.exit(1)


def run(cmd: list[str], *, dry_run: bool, stdin_bytes: bytes | None = None) -> None:
    printable = " ".join(shlex.quote(c) for c in cmd)
    if stdin_bytes is not None:
        printable += "   # <stdin: redacted>"
    print(f"$ {printable}")
    if dry_run:
        return
    subprocess.run(cmd, input=stdin_bytes, cwd=REPO_ROOT, check=True)


def current_docker_context() -> str:
    """The active docker context name (e.g. ``default``). The new builder
    is pinned to it so it can't inherit a stale endpoint from a previous
    install (a builder bound to a now-gone Docker Desktop socket is the
    classic failure)."""
    probe = subprocess.run(
        ["docker", "context", "show"], capture_output=True, text=True
    )
    name = probe.stdout.strip() if probe.returncode == 0 else ""
    return name or "default"


def ensure_buildx_builder(dry_run: bool) -> None:
    # A multi-arch `--push` needs the `docker-container` driver, not the
    # `default` docker driver. Rather than probe an existing builder's
    # health (``buildx inspect`` exits 0 even when the node's endpoint is
    # dead), always drop and recreate it bound to the current context —
    # bootstrapping costs a few seconds but guarantees the builder points
    # at the live daemon every run.
    context = current_docker_context()
    subprocess.run(["docker", "buildx", "rm", BUILDER_NAME], capture_output=True)
    run(
        ["docker", "buildx", "create", "--name", BUILDER_NAME,
         "--driver", "docker-container", "--bootstrap", context],
        dry_run=dry_run,
    )


def main() -> int:
    env = parse_env_file(ENV_FILE)
    user = env.get("DOCKERHUB_USERNAME", "").strip()
    token = env.get("DOCKERHUB_TOKEN", "").strip()
    env_version = env.get("VERSION", "").strip() or DEFAULT_VERSION

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", default=env_version,
                        help=f"image tag pushed alongside :latest (default {env_version}, from .env VERSION or {DEFAULT_VERSION})")
    parser.add_argument("--platform", default=DEFAULT_PLATFORM,
                        help=f"buildx --platform value (default {DEFAULT_PLATFORM})")
    parser.add_argument("--no-login", action="store_true",
                        help="skip `docker login` (assume already authenticated)")
    parser.add_argument("--dry-run", action="store_true",
                        help="print commands without running them")
    args = parser.parse_args()

    if not user:
        die("DOCKERHUB_USERNAME is missing from .env — see the 'Publish to Docker Hub' section in README.md")
    if not args.no_login and not token:
        die("DOCKERHUB_TOKEN is missing from .env — see the 'Publish to Docker Hub' section in README.md")

    image_versioned = f"{user}/{IMAGE_NAME}:{args.version}"
    image_latest = f"{user}/{IMAGE_NAME}:latest"

    ensure_buildx_builder(args.dry_run)

    if not args.no_login:
        run(
            ["docker", "login", "-u", user, "--password-stdin"],
            dry_run=args.dry_run,
            stdin_bytes=token.encode(),
        )

    run(
        [
            "docker", "buildx", "build",
            "--builder", BUILDER_NAME,
            "--platform", args.platform,
            "--tag", image_versioned,
            "--tag", image_latest,
            "--push",
            ".",
        ],
        dry_run=args.dry_run,
    )

    print()
    print(f"pushed {image_versioned} and {image_latest}")
    print(f"hub:   https://hub.docker.com/r/{user}/{IMAGE_NAME}/tags")
    print(f"run:   docker run --rm -p 8765:8765 \\")
    print(f"           -v ~/.claude/projects:/data/.claude/projects \\")
    print(f"           -v ~/.claude.json:/data/.claude.json:ro \\")
    print(f"           {image_latest}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except subprocess.CalledProcessError as e:
        die(f"command failed with exit code {e.returncode}: {' '.join(shlex.quote(c) for c in e.cmd)}")
