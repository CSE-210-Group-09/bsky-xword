# 0015. Keep SQLite on the VM's managed disk, with daily on-box backups

- Status: Accepted
- Date: 2026-12-05

## Context

The server indexes published results in SQLite (ADRs 0003 and 0005). The driver is `better-sqlite3` in WAL mode (`lib/db/index.ts`). #44 requires that a redeploy doesn't lose indexed results.

The results also live in each player's own repo (ADR 0005). So the index can in principle be rebuilt from Bluesky, but no tool for that exists yet.

Measured in E1 (`docs/deployment/experiments`):
- each result takes 368 bytes;
- the friends-leaderboard query takes under 6 ms (p95) for 5,000 followed accounts.

Neither size nor speed is a reason to leave SQLite. ADR 0014 puts the app on one Azure VM.

## Options

1. **The SQLite file on the VM's managed disk,** with a daily `sqlite3 .backup` kept on the same disk. No code changes and no extra service.
2. **Option 1, plus a copy off the VM** to Azure Blob Storage. This needs a storage account, credentials on the VM and a copy step.
3. **Option 1, plus Litestream** streaming the WAL to object storage, for second-level recovery. This adds a sidecar process, a bucket and its credentials.
4. **Azure Files (SMB),** which App Service and Container Apps use. Rejected in ADR 0014: SQLite locking is unreliable on network filesystems.
5. **Hosted libSQL (Turso) or Postgres.** These need new drivers and a rewrite of `lib/db` and its callers.

## Decision

Option 1:

- **The database is `/srv/xword/data/xword.db` on the VM's OS disk** (StandardSSD_LRS, 30 GB).
  - The app container mounts the directory at `/data`, with `DB_PATH=/data/xword.db`.
  - `/srv/xword/data` is owned by uid 1000, the image's `node` user.
- **Daily backup at 10:15 UTC** (2:15 Pacific), from a cron job that cloud-init installs:
  - `/usr/local/bin/xword-backup` runs `sqlite3 xword.db ".backup …"` into `/srv/xword/backups/xword-YYYY-MM-DD.db`.
  - It deletes copies older than 7 days.
  - `.backup` uses SQLite's online backup, which is safe while the app is writing.
  - **Verified 2026-12-09:** `/srv/xword/backups` held `xword-2026-12-06.db`, `-07` and `-08`, each written at 10:15 UTC and readable only by root.
- **One VM only.** SQLite has no replication.

### Restore

On the VM:

```bash
cd /srv/xword
docker compose stop app
sudo cp backups/xword-YYYY-MM-DD.db data/xword.db
sudo rm -f data/xword.db-wal data/xword.db-shm
sudo chown 1000:1000 data/xword.db
docker compose start app
```

## Consequences

- **The disk is protected against hardware failure.** Azure keeps three synchronous copies of a locally redundant managed disk inside the region.
- **The backups protect against our own mistakes,** such as a bad migration, an accidental delete or corruption. Data loss is then bounded at one day.
- **Nothing protects against losing the VM or its disk,** for example deleting the resource group, because the backups sit on the same disk.
  - This is an accepted risk for a run of about four weeks.
  - Anything lost from the index is still in players' repos (ADR 0005).
- **Upgrade paths** if that risk stops being acceptable:
  - a daily copy to Azure Blob Storage (option 2), or
  - Litestream (option 3).
- **No new code, process or credentials.**
- **Moving hosts means copying one file.**

## Open questions

- A backfill tool that rebuilds the index from players' repos would turn ADR 0005's "rebuildable" from a property into a procedure. It isn't needed for launch.
