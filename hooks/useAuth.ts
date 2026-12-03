import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthStatus, AuthUser } from '../types';
import { createAppView } from '../lib/atproto/appview';
import { AuthError, browserAuthClient, classifyAuthError, type AuthClient } from '../lib/atproto/oauth';

export interface Auth {
  status: AuthStatus;
  user?: AuthUser;
  /** Why the last login didn't finish (for example the player cancelled), shown by the login gate. */
  error?: string;
  /** Sends the player to Bluesky to sign in. Rejects with an AuthError if that can't start. */
  login: (handle: string) => Promise<void>;
  logout: () => Promise<void>;
}

/** Looks up the public profile for the header; falls back to the DID if Bluesky can't be reached. */
export type ProfileLoader = (did: string) => Promise<AuthUser>;

const appView = createAppView();

export const loadPublicProfile: ProfileLoader = async (did) => {
  const [profile] = await appView.getProfiles([did]);
  if (!profile) throw new Error('Profile not found');
  return profile;
};

/**
 * Set VITE_AUTH_MODE=mock to skip Bluesky entirely: any handle logs in as
 * did:plc:mock-<handle>. Used by the Playwright story tests and for working
 * without a test account. Ignored in production builds.
 */
export const MOCK_AUTH = import.meta.env.VITE_AUTH_MODE === 'mock' && !import.meta.env.PROD; // never in production builds

export const mockAuthClient = (): AuthClient => {
  let did: string | null = null;
  return {
    init: async () => did,
    signIn: async (handle) => { did = `did:plc:mock-${handle}`; },
    signOut: async () => { did = null; },
    onSessionDeleted: () => () => {},
  };
};

const defaultProfile: ProfileLoader = MOCK_AUTH ? async (did) => ({ did, handle: did.replace('did:plc:mock-', '') }) : loadPublicProfile;

/** Bluesky OAuth login (ADR 0004, 0011). The client and profile loader are injectable for tests. */
export function useAuth(client?: AuthClient, loadProfile: ProfileLoader = defaultProfile): Auth {
  // Like the old mock, each mounted app starts signed out in mock mode.
  const [mock] = useState(() => (MOCK_AUTH ? mockAuthClient() : undefined));
  client ??= mock ?? browserAuthClient;
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser>();
  const [error, setError] = useState<string>();
  // Session events can arrive before init() finishes (seen during a successful
  // sign-in), so only a deletion of the signed-in session counts as a logout.
  const currentDid = useRef<string | null>(null);

  const signedInAs = useCallback(async (did: string) => {
    let profile: AuthUser;
    try {
      profile = await loadProfile(did);
    } catch {
      profile = { did, handle: did };
    }
    currentDid.current = did;
    setUser({ ...profile, did }); // the session's DID wins over whatever the profile says
    setError(undefined);
    setStatus('signed-in');
  }, [loadProfile]);

  useEffect(() => {
    let cancelled = false;
    client.init().then(
      (did) => {
        if (cancelled) return;
        if (did) void signedInAs(did);
        else setStatus('signed-out');
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(new AuthError(classifyAuthError(err)).message);
        setStatus('signed-out');
      },
    );
    const unsubscribe = client.onSessionDeleted((did) => {
      if (did !== currentDid.current) return;
      currentDid.current = null;
      setUser(undefined);
      setStatus('signed-out');
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [client, signedInAs]);

  const login = useCallback(async (handle: string) => {
    setError(undefined);
    try {
      await client.signIn(handle);
    } catch (err) {
      throw err instanceof AuthError ? err : new AuthError(classifyAuthError(err), { cause: err });
    }
    // The real client navigates away before this point. The mock signs in directly.
    const did = await client.init();
    if (did) await signedInAs(did);
  }, [client, signedInAs]);

  const logout = useCallback(async () => {
    const did = currentDid.current;
    currentDid.current = null;
    setUser(undefined);
    setStatus('signed-out');
    if (!did) return;
    try {
      await client.signOut(did);
    } catch {
      // The local session is already gone; a failed revoke only leaves a token
      // that expires on its own. Logging the error could leak details, so don't.
    }
  }, [client]);

  return { status, user, error, login, logout };
}
