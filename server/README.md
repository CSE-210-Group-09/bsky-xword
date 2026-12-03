# API server

Use Node 22.12 or later. Copy `.env.example` to `.env` to customize `PORT`,
`DB_PATH`, and `PUBLIC_URL`. `DB_PATH` is reserved for the database module in #39;
this skeleton does not create a database. Relative paths resolve from the repository root.

`npm run dev` starts the Express API on port 3001 and Vite on port 3000.
Vite proxies `/api` to the configured API port. `npm run build` typechecks
and builds both applications. `npm start` runs the compiled server in production,
serving the SPA and API from one port. Run commands from the repository root.

Express was chosen for its familiar middleware and static serving support.
`server/app.ts` exports the app factory so routes can be tested without starting
the production entry point. Shared response contracts live in `types/api.ts`.
API failures use `{ "error": { "code": "NOT_FOUND", "message": "..." } }`
with an appropriate HTTP status. Internal error details are never returned.

Run `npm run test:server` for configuration, health, static routing, and error
checks. CI's `npm run build` also compiles the server after #21 is merged.

## POST /api/results

Body: `{ "uri": "at://<did>/io.github.cse-210-group-09.xword.result/<YYYY-MM-DD>" }`.
The server resolves the DID (`did:plc` via plc.directory, `did:web` via
`.well-known/did.json`), reads the record from the player's PDS, validates it, checks
that `puzzleDate` equals the record key and `puzzleId` matches that day's puzzle,
then upserts it into the index and returns the indexed entry. Posting the same URI again
refreshes the row from the repo. PDS URLs must be public `https` hosts.

| Status | Code | When |
| --- | --- | --- |
| 400 | `INVALID_URI` | not an `at://` URI for this collection with a date key |
| 404 | `RECORD_NOT_FOUND` | DID, or record in the repo, does not exist |
| 422 | `INVALID_RECORD` / `UNKNOWN_PUZZLE` | fails validation, date mismatch, no puzzle for that date, or wrong `puzzleId` |
| 502 | `UPSTREAM_ERROR` | DID host or PDS unreachable or returned an error |
| 503 | `UNAVAILABLE` | database, record fetcher or puzzle source not configured |

`npm run test:server` covers each path with a mocked DID resolver and PDS.
