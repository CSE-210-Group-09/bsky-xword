# Bluesky login (OAuth)

Players log in with Bluesky using `@atproto/oauth-client-browser` in the browser, as decided in [ADR 0004](adr/0004-bluesky-oauth.md) and [ADR 0011](adr/0011-browser-oauth-client.md). The server never sees tokens. The code lives in `lib/atproto/oauth.ts` (the client) and `hooks/useAuth.ts` (the React hook the login gate uses).

The app asks for one permission only: `atproto repo:io.github.cse-210-group-09.xword.result?action=create`. It can create our result records and nothing else. It cannot post, follow, or edit or delete anything, and the Bluesky consent screen shows a single line, "Repository: Publish changes".

## Development

```bash
npm run dev
```

Open **http://127.0.0.1:3000**, not `localhost`. Bluesky's development ("loopback") login only accepts an IP address, so the dev server listens on `127.0.0.1` and the app moves you there if you open `localhost:3000`.

Log in with a **test account**, not your personal one: type its handle, approve on bsky.social, and you come back to the app logged in. There's nothing to host or configure in development, because the client ID is built from the scope and redirect URL.

Expect to log in again about once a day in development; loopback sessions are short-lived.

### Mock login (no Bluesky account needed)

```bash
VITE_AUTH_MODE=mock npm run dev
```

Any handle logs in instantly as `did:plc:mock-<handle>`, and the dev server stays on `localhost:3000`. Vitest always uses this mode, and the Playwright story tests should too: add `env: { VITE_AUTH_MODE: 'mock' }` to `webServer` in `playwright.config.ts`. Never set it for a production build.

## Production (for the deployment issue, #44)

1. **Serve the app over HTTPS** from its public origin, for example `https://xword.example.com`. Bluesky requires HTTPS for non-development clients.
2. **Set `PUBLIC_URL`** to that origin (no trailing path):
   ```bash
   PUBLIC_URL=https://xword.example.com
   ```
3. The Express server then serves **`/client-metadata.json`** from `server/app.ts`. Its `client_id` is its own URL, `https://xword.example.com/client-metadata.json`, which the production build of the app uses as its client ID. The redirect URL is the app root, `https://xword.example.com/`.
4. **Check it** after deploying:
   ```bash
   curl https://xword.example.com/client-metadata.json
   ```
   `client_id` must exactly equal the URL you just fetched, and `redirect_uris` must be the app's root URL. If you serve the app from a different origin than `PUBLIC_URL`, login fails with an invalid `client_id` or `redirect_uri`.

Optionally, `client_name` and `logo_uri` in that document control how the app appears on the Bluesky consent screen.

## Errors players can see

| Situation | What the login gate says |
| --- | --- |
| Handle doesn't exist or is misspelled | "We couldn't find that Bluesky handle. Check the spelling and try again." |
| Player pressed Cancel on bsky.social | "Login was cancelled. Log in to play." |
| Bluesky unreachable / offline | "Couldn't reach Bluesky. Check your connection and try again." |
| Anything else | "Couldn't log you in. Please try again." |

Raw errors and tokens are never logged or shown.

## Notes

- **Sessions** are stored by the library in the browser's IndexedDB and restored on reload. Logging out revokes the tokens with Bluesky. If a session ends in another tab, or expires, this tab returns to the login gate.
- **Profile** (display name, avatar) comes from the public Bluesky AppView without auth. If that lookup fails, the player is still logged in and shown by DID.
- **Writing results** (#41) uses `restoreSession(did)` from `lib/atproto/oauth.ts` to get an authenticated session and calls `com.atproto.repo.createRecord` with the puzzle date as the record key.
- **Security advisory:** `npm audit` reports a high-severity `zod` advisory (GHSA-mrhx-c7xc-m3w5, memory exhaustion on oversized input) through the `@atproto/*` packages. The fix is only in zod 4, which the atproto libraries don't support yet. In this app it would only let a malicious OAuth server slow down the tab of a player who chose to log in through it. Revisit when `@atproto/oauth-client-browser` updates.
