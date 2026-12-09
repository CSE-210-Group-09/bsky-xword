# 0014. Host the app on one Azure VM under Azure for Students

- Status: Accepted
- Date: 2026-12-05

## Context

#44 asks for the MVP at a public HTTPS URL. ADR 0003 left the host open, with the warning that free tiers often wipe local disks. Measurements are in [`docs/deployment/experiments`](../deployment/experiments/README.md) (E0 to E3).

The app is one Node process that serves the SPA, `/api` and `/client-metadata.json`. Its database is one SQLite file (ADR 0003).

What the host must do:

1. **Keep the SQLite file across redeploys and restarts.** This is a #44 acceptance criterion.
2. **Answer within 10 seconds, even after sitting idle.** On every login, Bluesky's authorization server fetches our `/client-metadata.json` with a 10 second timeout (E3). A host that takes longer to wake the app makes the first login after a quiet period fail.
3. **Provide at least 256 MB of memory.** Peak memory was 136 MB at 100 concurrent requests (E2), and 109 MB with the heap capped at 96 MB (E2b).
4. **Give a free HTTPS subdomain.** The team has no domain.
5. **Cost $0 out of pocket, with no card on file.**
6. **Run at least through 2026-12-31.**

Storage isn't a constraint: a result takes 368 bytes, so 1 GB holds about 2.9 million results (E1).

## Options

Terms were checked on 2026-12-05. They change, so recheck them before relying on this table.

| Option | Keeps the file | Answers in under 10 s | Code changes | Card | Cost |
| --- | --- | --- | --- | --- | --- |
| A. Render free, SQLite on its disk | **No**: ephemeral disk, wiped on redeploy and spin-down | **No**: spins down after 15 min idle, about a minute to wake | None | No | $0 |
| B. Render free + Turso | Yes | **No**, same spin-down as A | Rewrite `lib/db` to the asynchronous `@libsql/client`, plus a second service | No | $0 |
| C. Fly.io machine + volume | Yes | Yes | None | **Yes** | about $2.34/month; no free plan for new accounts |
| D. Azure App Service F1 (free) | **Unreliable**: files live on SMB-backed Azure Files, where SQLite locking is unreliable | **No**: 60 CPU minutes a day, no Always On, idles out | None | No | $0 |
| E. Azure App Service B1 on student credit | **Unreliable**, same SMB storage as D | Yes | None | No | about $13/month of credit |
| F. Azure Container Apps | **Unreliable**: volumes are Azure Files (SMB) | **No** if it scales to zero | None | No | free grant, then credit |
| G. **Azure VM + managed disk, on student credit** | Yes: a block device, not a network share | Yes: always on | None | **No** | VM free (750 h/month); disk and IP draw on the $100 credit |
| H. Google Cloud e2-micro (always free) | Yes | Yes | None | **Yes** | $0 |
| I. Oracle Cloud Always Free | Yes | Yes | None | **Yes** | $0 |

- **A and B fail requirement 2,** and B also adds a second service, against ADR 0003.
- **D, E and F fail requirement 1 in practice.** Their persistent storage is an SMB share. SQLite's documentation advises against network filesystems, and there are reports of locking failures on exactly this setup.
- **C, H and I fail requirement 5,** because each needs a card.
- **G meets every requirement.**

### Azure for Students terms (checked 2026-12-05)

- **Credit:** $100, usable within 12 months. No credit card is required.
- **Out of credit:** "If you exhaust your available credits, your Azure subscription will be disabled" (offer terms, ms-azr-0170p). It does not turn into pay-as-you-go by itself, so it cannot bill anyone.
- **Free VMs:** 750 hours a month each of B1s, B2pts v2 (Arm) and B2ats v2 (AMD), for 12 months (azure.microsoft.com/free/students).
- **Not confirmed:** the public IP and the managed disk are not on the free list, so they draw on the credit. Their exact prices couldn't be read from the pricing pages. Check the real cost in Cost Management after 48 hours (V6).

## Decision

- **One Azure VM in Pranav's Azure for Students subscription,** in resource group `bsky-xword`, region `westus2`.
  - Ubuntu 24.04 LTS on `Standard_B2ats_v2`: 2 vCPU AMD burstable, 1 GiB RAM, covered by the student 750-hour allowance.
  - Created by `deploy/provision.sh` with first-boot setup from `deploy/cloud-init.yaml`.
- **Public URL:** `https://bsky-xword.westus2.cloudapp.azure.com`, from the VM's public IP DNS label.
  - Caddy terminates HTTPS and gets the certificate from Let's Encrypt itself.
  - `PUBLIC_URL` is set to that origin, as `docs/oauth.md` requires.
- **Always on.** There's no auto-stop to tune, so requirement 2 holds by construction.
- **Exactly one VM.** The SQLite file lives on its disk (ADR 0015). A second VM would have its own empty database.
- **Access:** SSH by key only.
  - `azureuser` is the admin account.
  - `deploy` is used by GitHub Actions (ADR 0016).
  - Ports 22, 80 and 443 are open.

### What happened during provisioning

- **Standard_B1s** in `westus2` failed with `SkuNotAvailable` (a capacity restriction).
- **`westus3`** was refused with `RequestDisallowedByAzure`. The student subscription's policy only allows westus2, swedencentral, canadacentral, denmarkeast and northcentralus.
- **B2ats v2** in `westus2` succeeded. It's covered by the same 750 free hours, so the fallback costs nothing extra.
- `provision.sh` therefore takes the region and size as arguments.

### Verification

| # | Check | Result |
| --- | --- | --- |
| V1 | The image builds and passes `deploy/smoke.sh` in CI: health, SPA, `client_id`, and the database surviving a new container | **Pass** (Image workflow, and inside Deploy) |
| V2 | First deploy from GitHub Actions, ending in the live check | **Pass**, 2026-12-06 00:39 UTC |
| V3 | External checks against the live URL | **Pass**, details below |
| V4 | Memory over the first week (`docker stats` on the VM), no out-of-memory restarts | **Pass so far** (2026-12-09, VM up 3 days): no kernel OOM kills, no container restarts or cgroup OOM events. App peak 76 MiB since its last deploy (each deploy starts a new container), Caddy peak 64 MiB over 3 days, 569 MB still available on the host. Recheck on 2026-12-13 for the full week |
| V5 | #44's persistence criterion: index a real result, redeploy, restart the VM, and the result is still on the leaderboard | **Pass.** Results indexed at 2026-12-06 00:54 UTC were still in the database after five later deploys (the last on 2026-12-08 22:54 UTC) and after a VM restart on 2026-12-09 02:18 UTC. Both containers came back on their own, and all six results (two for 2026-12-05, four for 2026-12-08) were intact |
| V6 | Cost in Cost Management after 48 hours | **Pass.** On 2026-12-09, about 3 days after provisioning, $99 of the $100 credit remained, so about $1 has been used. At that rate, running to 2026-12-31 costs under $10 of credit |
| V7 | #44's main criterion: a test account logs in, solves, publishes and sees the leaderboard on the live URL | **Publishing: pass.** Six results are indexed for 2026-12-05 and 2026-12-08, and `POST /api/results` only indexes a record it has fetched and validated from the player's PDS. Seeing the live leaderboard still needs a tester's confirmation |

V3 details:
- `GET /api/health` returns 200.
- `GET /` returns the SPA with 200 in about 0.1 s.
- `client_id` is exactly `https://bsky-xword.westus2.cloudapp.azure.com/client-metadata.json`.
- Plain HTTP redirects to HTTPS with 308.
- The certificate is from Let's Encrypt (issuer YE2) and expires 2027-03-05. Caddy renews it.
- Time to first byte of `/client-metadata.json` was at most 0.11 s over 5 requests, far inside Bluesky's 10 s.

## Consequences

- **$0 out of pocket.** The VM hours are free, and the disk and IP draw on the $100 credit. The credit runs out before anyone could be billed, because the subscription is disabled instead.
- **No code changes.** The app already reads `PORT`, `PUBLIC_URL`, `DB_PATH` and `PUZZLES_DIR` (`server/config.ts`).
- **We operate a server.**
  - Ubuntu's unattended-upgrades applies security patches.
  - SSH accepts keys only.
  - Docker's `local` log driver rotates container logs.
  - This is more upkeep than a managed platform, and acceptable for a run of about four weeks.
- **One owner.** The subscription belongs to Pranav. Teammates deploy by merging to `main` (ADR 0016) and don't need Azure access, but only Pranav can resize, restore or delete the VM.
- **Single instance.** A deploy restarts the app container, so the site is down for a few seconds. That's acceptable for a daily mini.
- **Lock-in is small.** The image is a plain Dockerfile (ADR 0016) and the data is one SQLite file. Moving to Fly.io (option C) or another VM means copying one file.
- **After 2026-12-31** the team decides:
  - either keep it running on the remaining credit,
  - or delete everything with `az group delete -n bsky-xword`.
  - Players' results stay in their own repos either way (ADR 0005).
