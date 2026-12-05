# 0015. Keep SQLite on a persistent volume, backed up by daily snapshots

- Status: Proposed
- Date: 2026-12-05

## Context

The server indexes published results in SQLite (ADRs 0003 and 0005). The driver is `better-sqlite3` in WAL mode (`lib/db/index.ts`). #44 requires that a redeploy doesn't lose indexed results.

The results also live in each player's own repo (ADR 0005). So the index can in principle be rebuilt from Bluesky, but no tool for that exists yet.

Measured in E1 (`docs/deployment/experiments`):
- each result takes 368 bytes;
- the friends-leaderboard query takes under 6 ms (p95) for 5,000 followed accounts.

Neither size nor speed is a reason to leave SQLite.

## Options

1. **The SQLite file on the host's persistent volume, with the host's volume snapshots for backup.** No code changes and no extra service.
2. **The same, plus Litestream** streaming the WAL to object storage, for second-level recovery. This adds a sidecar process, a bucket and its credentials.
3. **Hosted libSQL (Turso).** This needs the asynchronous `@libsql/client`, so `lib/db` and every handler that calls it would be rewritten (see ADR 0014, option B).
4. **Postgres.** A new driver, new migrations and a second service.

## Decision

Option 1:
- Mount a **1 GB** Fly volume (the smallest size) at `/data`, and set `DB_PATH=/data/xword.db`. 1 GB holds about 2.9 million results.
- Take **daily volume snapshots** and keep them for **7 days**. The database is a few MB, well under Fly's 10 GB of free snapshot storage.
- Run **one machine only** (ADR 0014). A volume attaches to a single machine, and SQLite has no replication.
- **Restore:** create a volume from a snapshot (`fly volumes create --snapshot-id …`) and attach it to the machine.

## Consequences

- **Data loss is bounded at one day.** A snapshot is a block-level copy taken while SQLite is running. SQLite treats restoring one like recovering from a power cut, which its WAL design is built for. Anything indexed after the last snapshot is lost from the index, but stays in players' repos (ADR 0005).
- **No new code, process or credentials.**
- **Moving hosts means copying one file.**
- **Litestream (option 2) is the upgrade path** if a day of possible index loss ever matters more than its extra moving parts.

## Open questions

- A backfill tool that rebuilds the index from players' repos would turn ADR 0005's "rebuildable" from a property into a procedure. It isn't needed for launch.
