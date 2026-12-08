# Bluesky Xword (bsky-xword)

A daily 5x5 mini crossword built on the **AT Protocol (Bluesky)**. Players log in with Bluesky, solve the day's mini, and compare times on a leaderboard made up of the accounts they follow. Results are saved as records in each player's own AT Protocol repository.

- **Live app:** https://bsky-xword.westus2.cloudapp.azure.com
- **Project board:** [bsky-xword MVP](https://github.com/orgs/CSE-210-Group-09/projects/4)
- **Design decisions:** [`docs/adr/`](docs/adr/README.md)
- **MVP requirements:** [`proposal/updated-MVP-requirements.md`](proposal/updated-MVP-requirements.md)
- **Deployment runbook:** [`docs/deployment/README.md`](docs/deployment/README.md)

> **Status:** the MVP is built and deployed: daily puzzle, Bluesky login, result publishing, and the friends leaderboard. Puzzles are scheduled through 2026-12-31. Remaining work, including the three-account acceptance test ([#45](https://github.com/CSE-210-Group-09/bsky-xword/issues/45)), is on the project board.

---

## MVP scope

A single page with:

1. **5x5 mini crossword**, a new puzzle each day ("today" is Pacific time). If no puzzle exists for the day, the app shows an error.
2. **Timer** that pauses while the tab is hidden.
3. **Reveal square**: unlimited, **+10s** per revealed square.
4. **Check puzzle**: unlimited, **+30s** per check.
5. **Friends leaderboard**: hidden until you finish; shows you plus accounts you follow on Bluesky who have solved today's puzzle, ranked by time including penalties.
6. **Share**: Wordle-style text with your time, rank, and a link, sent to the Bluesky composer or copied to the clipboard.
7. **Login gate**: logged-out users see a blurred page and a Bluesky login popup; logged-in users see their handle in the top right.

Gameplay rules: progress is saved in the browser; one attempt per puzzle, and the first completion is final. Times are reported by the client and trusted (see [ADR 0006](docs/adr/0006-trust-client-reported-results.md)).

---

## Architecture

```text
Browser (Vite + React SPA)
  ├─ Bluesky OAuth ───────────────► user's PDS
  ├─ write result record ─────────► user's PDS  (io.github.cse-210-group-09.xword.result)
  └─ /api ──► Node server (Express; also serves the built SPA and /client-metadata.json in production)
                ├─ GET  /api/puzzle/today     reads puzzles/YYYY-MM-DD.json
                ├─ POST /api/results          fetches the record from the user's PDS, validates, indexes
                ├─ GET  /api/leaderboard      getFollows (public AppView) ∩ indexed results
                └─ SQLite                     index of results (rebuildable from repos)
```

| Concern | Decision | ADR |
| --- | --- | --- |
| Base | Standalone app (not a Crosshare fork) | [0002](docs/adr/0002-standalone-app-not-crosshare.md) |
| Stack | Vite + React + TypeScript SPA; small Node + TypeScript server; SQLite | [0003](docs/adr/0003-vite-spa-with-node-server-and-sqlite.md) |
| Identity | Bluesky OAuth (`@atproto/oauth-client-*`) | [0004](docs/adr/0004-bluesky-oauth.md) |
| Results | AT Protocol records in the player's repo, keyed by puzzle date; indexed in SQLite | [0005](docs/adr/0005-results-as-atproto-records.md) |
| Trust | Solution sent to the client; client-reported times | [0006](docs/adr/0006-trust-client-reported-results.md) |
| Puzzles | `puzzles/YYYY-MM-DD.json` in this repo, Pacific time, no fallback | [0007](docs/adr/0007-daily-puzzle-supply.md) |
| Gameplay | Browser-saved progress, one attempt, +10s reveal / +30s check | [0008](docs/adr/0008-gameplay-rules.md) |
| Leaderboard | Self + followed accounts, solvers only | [0009](docs/adr/0009-friends-leaderboard.md) |
| Sharing | Time, rank, and link via Bluesky compose intent or clipboard | [0010](docs/adr/0010-share-format.md) |
| OAuth client | Runs in the browser; the server never sees tokens | [0011](docs/adr/0011-browser-oauth-client.md) |
| Testing | Unit (Vitest), integration and end-to-end (Playwright) | [0012](docs/adr/0012-test-layers-and-playwright.md) |
| Saved progress | `localStorage`, one key per puzzle date and player | [0013](docs/adr/0013-saved-progress-in-localstorage.md) |
| Hosting | One Azure VM under Azure for Students | [0014](docs/adr/0014-host-on-an-azure-vm.md) |
| Production data | SQLite on the VM's disk, with daily backups | [0015](docs/adr/0015-sqlite-on-the-vm-disk.md) |
| Deployment | Docker image built in GitHub Actions, shipped over SSH | [0016](docs/adr/0016-docker-image-shipped-over-ssh.md) |
| Puzzle runway | Keep a week of puzzles merged ahead (the warning workflow is not built yet) | [0017](docs/adr/0017-puzzle-runway.md) |

Each ADR's status is listed in the [ADR index](docs/adr/README.md).

---

## Repository structure

```text
bsky-xword/
├── src/                 # Vite entry point, App.tsx, styles, component tests
├── components/          # React components
│   ├── crossword/       #   grid, cells, current clue, clue list
│   ├── layout/          #   header, login gate
│   ├── leaderboard/     #   friends leaderboard
│   └── modals/          #   completion modal, share buttons
├── hooks/               # puzzle, timer, auth, leaderboard, and publishing hooks
├── lib/
│   ├── atproto/         # OAuth, result records, publishing, AppView and PDS reads
│   ├── db/              # SQLite access and migrations
│   └── puzzles/         # puzzle parsing, "today", saved progress
├── server/              # Express API (see server/README.md)
├── types/               # shared TypeScript types
├── puzzles/             # daily puzzle files, YYYY-MM-DD.json (see puzzles/README.md)
├── lexicons/            # AT Protocol Lexicon for result records
├── tests/               # unit tests, server and database smoke tests, Playwright specs
├── scripts/             # puzzle validation and build helpers
├── deploy/              # VM provisioning, Compose, Caddy, release and smoke scripts
├── data/                # local SQLite database (gitignored)
├── docs/                # ADRs, deployment runbook, OAuth and result record notes
├── spikes/              # throwaway experiments
└── proposal/            # requirements; refined-proposal.md is superseded (Crosshare plan)
```

---

## Running locally

Use Node.js 24 LTS, as CI and the production image do.

```bash
npm install
npm run dev        # app on http://127.0.0.1:3000, API on port 3001
```

Open the IP address, not `localhost`: Bluesky login needs it (see [`docs/oauth.md`](docs/oauth.md)). No configuration is required; to change defaults, copy `.env.example` to `.env`.

Other scripts:

```bash
npm run typecheck        # TypeScript checks
npm run build            # typecheck + production build of the app and server
npm start                # after a build: serve the app and API from one port
npm run validate-puzzles # check every file in puzzles/
```

Use dedicated Bluesky test accounts, not personal accounts, when testing login and result publishing. To work without an account, run `VITE_AUTH_MODE=mock npm run dev`. Login setup, including production, is in [`docs/oauth.md`](docs/oauth.md).

---

## Contributing

- Pick up work from the [project board](https://github.com/orgs/CSE-210-Group-09/projects/4); each issue lists its dependencies and relevant ADRs.
- Work on a branch and open a PR against `main`.
- Changing a recorded decision? Add a new ADR (see [`docs/adr/README.md`](docs/adr/README.md)) rather than editing an accepted one.

## Running tests

Install dependencies with `npm ci`.

```bash
npm test            # run the Vitest suite once
npm run test:watch  # rerun tests while editing
npm run test:server # API smoke tests
npm run test:db     # database smoke tests
npm run typecheck
npm run build
```

Vitest uses jsdom and React Testing Library for component tests. Tests can import
`describe`, `it`, `expect`, and `vi` from `vitest`; name files `*.test.ts` or
`*.test.tsx`. `src/App.test.tsx` demonstrates a timer test with a fake clock.

Browser tests use Playwright ([ADR 0012](docs/adr/0012-test-layers-and-playwright.md)).
Install the browser once, then run them; each command starts `npm run dev` itself.

```bash
npx playwright install --only-shell chromium
npm run test:integration # tests/integration: one spec per story
npm run test:e2e         # tests/e2e: the whole daily flow
```

Work test first: unit tests on each task branch before its code, the story's
integration spec first on the story branch, and end-to-end tests ahead of the
stories they need. A test written before its feature is marked `test.fail(...)`
with the issue number; the PR that makes it pass deletes the marker.

For every pull request and push to `main`, the CI workflow installs dependencies,
type checks, builds, runs the Vitest, server, and database tests, validates the
puzzle files, and runs the Playwright integration and end-to-end tests. A separate
Image workflow builds the production Docker image and smoke-tests it.

## Deployment

When CI passes on `main`, the Deploy workflow ships that commit to the live site.
This includes new puzzles, so merge a puzzle file before its Pacific date.
Rollback, backups, and VM access are covered in the
[deployment runbook](docs/deployment/README.md).

## Results database

The API creates the SQLite index and runs versioned SQL migrations automatically
before listening. `DB_PATH` selects the file, defaulting to `data/local.db`; missing
parent directories are created. Keep that file on persistent storage in production.
The build copies migrations into `dist-server` alongside the compiled database module.

`lib/db/index.ts` exposes `openResultsDatabase(path)` with `upsertResult`,
`getResultsForDate`, and `close`, keeping the driver behind one interface. The query
returns only requested DIDs for the specified date, ordered by time. Upsert refreshes
the server's cached copy of a repo record, including CID and indexing timestamp.
The publishing flow enforces first completion; this index does not prevent repo edits.

Run `npm run test:db` for in-memory query/upsert tests and an on-disk migration restart
test. To add a migration, add the next zero-padded SQL file to `lib/db/migrations/`;
applied files are recorded in `schema_migrations` and must not be edited.
