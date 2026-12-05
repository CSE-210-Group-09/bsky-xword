# 0014. Host the app on one Fly.io machine

- Status: Proposed
- Date: 2026-12-05

## Context

#44 asks for the MVP at a public HTTPS URL. ADR 0003 left the host open, with the warning that free tiers often wipe local disks. Measurements are in [`docs/deployment/experiments`](../deployment/experiments/README.md) (E0 to E3).

The app is one Node process that serves the SPA, `/api` and `/client-metadata.json`. Its database is one SQLite file (ADR 0003).

What the host must do:

1. **Keep the SQLite file across redeploys and restarts.** This is a #44 acceptance criterion.
2. **Answer within 10 seconds, even after sitting idle.** On every login, Bluesky's authorization server fetches our `/client-metadata.json` with a 10 second timeout (E3). A host that takes longer to wake the app makes the first login after a quiet period fail.
3. **Provide at least 256 MB of memory.** Peak memory was 136 MB at 100 concurrent requests (E2), and 109 MB with the heap capped at 96 MB (E2b).
4. **Give a free HTTPS subdomain.** The team has no domain.
5. **Keep the cost low, and let more than one teammate deploy.**

Storage isn't a constraint: a result takes 368 bytes, so 1 GB holds about 2.9 million results (E1).

## Options

Prices were checked on 2026-12-05 against each host's pricing pages and docs. They change, so recheck them before signing up.

| Option | Keeps the file | Wakes in under 10 s | Code changes | Cost per month |
| --- | --- | --- | --- | --- |
| A. Render free, SQLite on its disk | **No**: the disk is ephemeral and wiped on redeploy, restart and spin-down | **No**: spins down after 15 min idle and takes about a minute to wake | None | $0 |
| B. Render free + Turso (hosted libSQL) | Yes | **No**, same spin-down as A | Rewrite `lib/db` from synchronous `better-sqlite3` to the asynchronous `@libsql/client`, plus a second service and its credentials | $0 |
| C. Render Starter + persistent disk | Yes | Yes (always on) | None | about $7 + $0.25 per GB |
| D. Railway Hobby + volume | Yes | Yes | None | $5 subscription, which includes $5 of usage; volumes $0.15 per GB |
| E. **Fly.io machine + volume** | Yes | Yes. Always-on, or auto-stop if V2 passes | None | shared-cpu-1x 256 MB: $2.19; volume $0.15 per GB; snapshots free under 10 GB |
| F. Heroku (Student Pack credit) | No: dynos have ephemeral disks, so this needs Postgres | Yes | Rewrite to Postgres | covered by $13/month credit |
| G. DigitalOcean (Student Pack) | — | — | — | The Student Pack offer ended 2026-07-31 |

Requirements 1 and 2 rule out A and B, whatever they cost. B and F also break ADR 0003's single process with no separate database service. C, D and E all meet every requirement without code changes, so cost decides between them.

## Decision

- **Host on Fly.io:** one `shared-cpu-1x` machine with 256 MB, in region `lax` (Los Angeles), the nearest region to the team and to Bluesky's US servers.
- **Exactly one machine.** The SQLite file lives on that machine's volume (ADR 0015), and a second machine would have its own empty database. `fly launch` creates two machines by default for redundancy, so scale to one right after.
- **Public URL:** `https://<app-name>.fly.dev`, with `PUBLIC_URL` set to that origin (`docs/oauth.md`).
- **Stop policy:** start always-on (`min_machines_running = 1`), which is the safe choice for requirement 2. Switch to auto-stop only if V2 shows that waking stays well inside Bluesky's 10 seconds. The saving is about $2 a month, so it's worth having but not worth risking failed logins.
- **Billing:** the Fly organization is owned by one teammate's account with a card, and the rest of the team is invited to it, so anyone can deploy and read logs.

### Verification after the first deploy

| # | Check | Pass when | If it fails |
| --- | --- | --- | --- |
| V1 | Memory over the first week of real use (Fly metrics), and no out-of-memory restarts in `fly logs` | Peak memory below 200 MB | Scale to 512 MB (one command, about $1.50 more per month) |
| V2 | Wake time: stop the machine, then time the first byte of `/client-metadata.json` from outside Fly, 10 times | p95 under 3 s (30% of Bluesky's 10 s timeout) | Stay always-on |
| V3 | #44's persistence criterion: index a result, redeploy, restart the machine | The result is still on the leaderboard | Block launch, and recheck the volume mount and `DB_PATH` |
| V4 | #44's main criterion: a test account logs in, solves, publishes and sees the leaderboard on the `fly.dev` URL | The whole flow works | Fix before launch |

## Consequences

- **Cost:** about $2.34 a month (machine plus a 1 GB volume), on a card. Fly has no free plan for new accounts.
- **No code changes.** The app already reads `PORT`, `PUBLIC_URL`, `DB_PATH` and `PUZZLES_DIR` (`server/config.ts`).
- **Single instance:** a deploy restarts the one machine, so the site is down for a few seconds while it starts (0.4 s for Node itself, per E0). That's acceptable for a daily mini.
- **Lock-in is small.** The image is a plain Dockerfile (ADR 0016) and the data is one SQLite file, so moving to C or D later means copying one file.

## Open questions

- Whose card, and who owns the Fly organization.
