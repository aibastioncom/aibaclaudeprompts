# Changelog — 0.3.0

## Frontend version from package.json

- The top-bar version (`VERSION` in `frontend/src/api.ts`) is now read
  from `frontend/package.json` instead of a hardcoded string, so it
  tracks the package version on every release bump. `EXPO_PUBLIC_VERSION`
  can still override it at build time.
