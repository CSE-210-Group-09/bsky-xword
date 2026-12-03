import {
  BrowserOAuthClient,
  OAuthCallbackError,
  buildAtprotoLoopbackClientMetadata,
  type OAuthSession,
} from '@atproto/oauth-client-browser';

import { OAUTH_SCOPE } from './scope';

export { OAUTH_SCOPE, RESULT_COLLECTION } from './scope';

/**
 * Browsers can't use DNS, so handles resolve over HTTP. This sends the typed
 * handle and the player's IP to Bluesky, which every player already uses.
 */
const HANDLE_RESOLVER = 'https://bsky.social';

export type AuthErrorKind = 'unknown-handle' | 'cancelled' | 'network' | 'failed';

/** Shown to players by the login gate. Never includes tokens or raw server errors. */
export const AUTH_ERROR_MESSAGES: Record<AuthErrorKind, string> = {
  'unknown-handle': "We couldn't find that Bluesky handle. Check the spelling and try again.",
  cancelled: 'Login was cancelled. Log in to play.',
  network: "Couldn't reach Bluesky. Check your connection and try again.",
  failed: "Couldn't log you in. Please try again.",
};

export class AuthError extends Error {
  constructor(readonly kind: AuthErrorKind, options?: ErrorOptions) {
    super(AUTH_ERROR_MESSAGES[kind], options);
    this.name = 'AuthError';
  }
}

/** The OAuth operations the app needs, so tests can swap in a fake. */
export interface AuthClient {
  /**
   * Restores a saved session or finishes a login redirect. Resolves the
   * player's DID, or null when signed out. Rejects with AuthError when a login
   * redirect came back with an error (for example the player pressed Cancel).
   */
  init(): Promise<string | null>;
  /** Sends the player to their Bluesky sign-in page. Only settles if that fails. */
  signIn(handle: string): Promise<void>;
  /** Revokes the session's tokens and forgets it. */
  signOut(did: string): Promise<void>;
  /** Called when a session ends outside the app: expiry, revocation, or logout in another tab. */
  onSessionDeleted(listener: (did: string) => void): () => void;
}

/** Turns any login failure into one of the cases the login gate explains. */
export function classifyAuthError(error: unknown): AuthErrorKind {
  if (error instanceof AuthError) return error.kind;
  if (error instanceof OAuthCallbackError) {
    return error.params.get('error') === 'access_denied' ? 'cancelled' : 'failed';
  }
  const chain: Error[] = [];
  for (let e: unknown = error; e instanceof Error && chain.length < 10; e = e.cause) chain.push(e);
  // The library wraps a failed fetch in "Failed to resolve identity", so look
  // for the network failure anywhere in the chain before blaming the handle.
  // fetch() rejects with a TypeError when the request never reaches the server.
  if (chain.some((e) => e.name === 'TypeError' && /fetch|network|load failed/i.test(e.message))) return 'network';
  if (chain.some((e) => /resolve identity|does not resolve|invalid handle/i.test(e.message))) return 'unknown-handle';
  return 'failed';
}

function clientMetadata() {
  // Development uses the loopback client: the scope and redirect URI are encoded
  // in the client ID, so nothing needs to be hosted (ADR 0011).
  return buildAtprotoLoopbackClientMetadata({
    scope: OAUTH_SCOPE,
    redirect_uris: [`${window.location.origin}/`],
  });
}

let clientPromise: Promise<BrowserOAuthClient> | undefined;
let initPromise: Promise<string | null> | undefined;
const deletedListeners = new Set<(did: string) => void>();

/** One client per page. Production loads /client-metadata.json, served by our Express server. */
function getClient(): Promise<BrowserOAuthClient> {
  clientPromise ??= (async () => {
    const onSessionDeleted = (did: string) => deletedListeners.forEach((listener) => listener(did));
    if (import.meta.env.DEV) {
      return new BrowserOAuthClient({ clientMetadata: clientMetadata(), handleResolver: HANDLE_RESOLVER, onSessionDeleted });
    }
    return BrowserOAuthClient.load({
      clientId: `${window.location.origin}/client-metadata.json`,
      handleResolver: HANDLE_RESOLVER,
      onSessionDeleted,
    });
  })();
  return clientPromise;
}

/** The real client. Created lazily so tests and the mock mode never touch IndexedDB. */
export const browserAuthClient: AuthClient = {
  init() {
    // init() must run exactly once per page load. React StrictMode runs effects
    // twice in development, so the promise is shared rather than per component.
    initPromise ??= getClient()
      .then((client) => client.init())
      .then((result) => result?.session.did ?? null)
      .catch((error: unknown) => {
        throw new AuthError(classifyAuthError(error), { cause: error });
      });
    return initPromise;
  },
  async signIn(handle) {
    try {
      const client = await getClient();
      await client.signInRedirect(handle);
    } catch (error) {
      throw new AuthError(classifyAuthError(error), { cause: error });
    }
  },
  async signOut(did) {
    const client = await getClient();
    await client.revoke(did);
  },
  onSessionDeleted(listener) {
    deletedListeners.add(listener);
    return () => deletedListeners.delete(listener);
  },
};

/** The OAuth session for writing records (#41). Refreshes tokens when needed. */
export async function restoreSession(did: string): Promise<OAuthSession> {
  const client = await getClient();
  return client.restore(did);
}

/**
 * Loopback OAuth only accepts IP origins (ADR 0011), so in development move
 * http://localhost:3000 to http://127.0.0.1:3000 before anything else runs.
 * Returns true when the page is about to reload.
 */
export function redirectToLoopbackIp(location: Location = window.location): boolean {
  if (location.hostname !== 'localhost') return false;
  const url = new URL(location.href);
  url.hostname = '127.0.0.1';
  location.replace(url.toString());
  return true;
}
