# Deployment experiments (#44)

Measurements behind ADRs 0014 to 0017. Each script runs against a local production build of `main` at `ca6c8cc`. The raw output sits next to it as `*.result.json`.

**Machine:** a 32-core AMD EPYC 7763 lab server with 188 GB of RAM, running Node 24.11.1. Everything ran at `nice -n 19`, and the load generator ran on the same machine as the server, over loopback. These numbers therefore describe the app, not the network, and a small cloud machine will be slower per request. The ADRs only use them for sizing and for ruling options out, never as latency promises.

## Setup

```bash
npm ci && npm run build
NODE_ENV=production PORT=4100 PUBLIC_URL=https://xword.example.test DB_PATH=/tmp/xword-test.db \
  node dist-server/server/index.js &
```

## E0: does the production build serve what deployment needs?

`curl` against the server above:

| Request | Result |
| --- | --- |
| `GET /api/health` | 200; the first 200 arrived **432 ms** after `node` started |
| `GET /` | 200, the built SPA |
| `GET /client-metadata.json` | 200; `client_id` is exactly `https://xword.example.test/client-metadata.json` and `redirect_uris` is the site root, as `docs/oauth.md` requires |
| `GET /api/puzzle/today` | **404 `PUZZLE_NOT_FOUND`** on 2026-12-05: the last puzzle file is 2026-11-29 (see ADR 0017) |

Idle resident memory was **96 MB**.

## E1: disk per result and leaderboard query time (`db-growth.mjs`)

```bash
node docs/deployment/experiments/db-growth.mjs /tmp/xword-growth.db
```

This inserts 1,000 players × 30 days = 30,000 results with realistic DIDs, URIs and CIDs through the production `ResultsDatabase`. It then runs `getResultsForDate` 200 times each for 100, 1,000 and 5,000 followed accounts.

| Measure | Value |
| --- | --- |
| File size (database + WAL) | 11.05 MB, so **368 bytes per result** |
| Results that fit in 1 GB | about 2.9 million (100 players playing daily for about 80 years) |
| Insert | 0.05 ms per result |
| Leaderboard query, p95 | 0.68 ms (100 follows), 2.3 ms (1,000), 5.8 ms (5,000) |

## E2: latency and memory under load (`load.mjs`)

```bash
node docs/deployment/experiments/load.mjs http://127.0.0.1:4100 <server pid>
```

This sends 5,000 requests per run at concurrency 10 or 100 and samples the server's resident memory every 20 ms.

| Path | Concurrency | Requests/s | p99 | Errors | Peak memory |
| --- | --- | --- | --- | --- | --- |
| `/api/health` | 10 | 4,643 | 7.1 ms | 0 | 108 MB |
| `/api/health` | 100 | 5,859 | 37.6 ms | 0 | 110 MB |
| `/` | 100 | 6,612 | 27.5 ms | 0 | 135 MB |
| `/client-metadata.json` | 100 | 7,314 | 25.2 ms | 0 | 136 MB |

`/api/results` and `/api/leaderboard` call Bluesky (the PDS and the AppView), so they weren't load tested; hammering Bluesky would be rude. Their database side is covered by E1.

## E2b: the same load with the heap capped at 96 MB

`NODE_OPTIONS=--max-old-space-size=96` on the server, with the same script. This result is in `load-heap96.result.json`.

Throughput and p99 were unchanged and there were no errors. Peak memory was **109 MB**, against a 96 MB heap.

**Limit:** this is a proxy. A real 256 MB cap (a container or cgroup) couldn't be set on this machine, because there is no Docker or user systemd access. ADR 0014 therefore checks memory on the deployed machine (V1).

## E3: how long Bluesky waits for our client metadata (source reading)

On every login, the Bluesky authorization server fetches `client_id`, our `/client-metadata.json`, and caches it. The fetch goes through `safeFetchWrap` in `@atproto-labs/fetch-node`, whose default is `timeout = 10e3`, which is **10 seconds**. The source is [`packages/internal/fetch-node/src/safe.ts`](https://github.com/bluesky-social/atproto/blob/main/packages/internal/fetch-node/src/safe.ts), and `oauth-provider.ts` uses it as `safeFetch = safeFetchWrap({ fetch: unsafeFetch })`.

**Consequence:** a host that takes longer than about 10 seconds to wake a sleeping app fails the first login after an idle period.
