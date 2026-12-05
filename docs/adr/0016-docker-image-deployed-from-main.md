# 0016. Ship a Docker image, deployed from main by GitHub Actions after CI passes

- Status: Proposed
- Date: 2026-12-05

## Context

ADR 0014 hosts the app on Fly.io, which runs container images.

The build is `npm run build`, which typechecks, builds the SPA into `dist/` and compiles the server into `dist-server/`. Production starts with `npm start`.

Two details shape the image:
- `better-sqlite3` is a native module, so the image must match the platform it was installed on.
- Puzzle files are read from disk (ADR 0007), so they ship in the image.

#44 asks for deploys from `main`, either by hand or by GitHub Actions. CI runs on Node 24 (`.github/workflows/ci.yml`).

## Options

- **How the image is built:** a Dockerfile we write, or Fly's generated one from `fly launch`.
- **Where it's built:** on Fly's remote builder (the default for `fly deploy`) or in CI.
- **How deploys start:** manually with `fly deploy`, or automatically on every push to `main`.

## Decision

- **Our own two-stage Dockerfile, on `node:24-bookworm-slim`** to match CI.
  - The build stage runs `npm ci` and `npm run build`.
  - The final stage holds only `dist/`, `dist-server/`, `puzzles/` and production `node_modules` (`npm ci --omit=dev`).
  - Both stages use the same Debian base, so the `better-sqlite3` binary matches.
  - We write it rather than generate it, so it's reviewed like code and doesn't change when the CLI does.
- **Build on Fly's remote builder.** CI then needs no Docker, only `flyctl`.
- **Deploy on every push to `main`, but only once CI has passed.** A `deploy.yml` workflow triggers on `workflow_run` of CI and runs `flyctl deploy --remote-only` with a deploy-scoped `FLY_API_TOKEN` stored as a repository secret.
  - Merging is then the only step needed to ship.
  - That includes new puzzles (ADR 0017).
- **Fly's health check calls `/api/health`.** A release that doesn't become healthy fails, and the old image stays up.
- **`fly deploy` by hand stays the documented fallback,** for when Actions is down or for the first deploy.

## Consequences

- **The build is reproducible:** the same Dockerfile works locally (`docker build .`), on Fly, or on another container host (ADR 0014, options C and D).
- **Main must stay deployable,** because every merge ships. The branch ruleset already requires two approvals and a green CI check.
- **Secrets in GitHub:** only `FLY_API_TOKEN`. App settings (`PUBLIC_URL`, `DB_PATH`, `NODE_ENV`) live in `fly.toml` because none of them are secret.
- **Short downtime per deploy:** with one machine (ADR 0014), each deploy restarts it.
- **The image hasn't been built yet.** Docker wasn't available on the machine used for the experiments, so the first remote build is the test. V1 to V4 in ADR 0014 check the result.
