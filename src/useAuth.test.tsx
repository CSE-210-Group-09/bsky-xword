import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { OAuthCallbackError } from '@atproto/oauth-client-browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuth, type ProfileLoader } from '../hooks/useAuth';
import { AuthError, classifyAuthError, type AuthClient } from '../lib/atproto/oauth';
import { LoginGate } from '../components/layout/LoginGate';

afterEach(cleanup);

const DID = 'did:plc:45dl7sethhtpmvkff5xai3hk';

/**
 * Behaves like the browser client: init() reports the stored session (or the
 * error a login redirect came back with), signIn() would navigate away, and
 * deletions are pushed through onSessionDeleted.
 */
function fakeClient({ session = null as string | null, initError = undefined as unknown, signInError = undefined as unknown } = {}) {
  const listeners = new Set<(did: string) => void>();
  const client = {
    init: vi.fn(async () => {
      if (initError) throw initError;
      return session;
    }),
    signIn: vi.fn(async () => {
      if (signInError) throw signInError;
      return new Promise<void>(() => {}); // the page is navigating to Bluesky
    }),
    signOut: vi.fn(async () => {}),
    onSessionDeleted: vi.fn((listener: (did: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
  } satisfies AuthClient;
  return { client, deleteSession: (did: string) => listeners.forEach((l) => l(did)) };
}

const profile: ProfileLoader = async (did) => ({
  did, handle: 'vkt5451.bsky.social', displayName: 'Vincent', avatar: 'https://cdn.bsky.app/a.jpg',
});

function renderAuth(client: AuthClient, loadProfile: ProfileLoader = profile) {
  return renderHook(() => useAuth(client, loadProfile));
}

describe('useAuth', () => {
  it('starts loading, then shows the login gate when there is no session', async () => {
    const { client } = fakeClient();
    const { result } = renderAuth(client);
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(result.current.user).toBeUndefined();
    expect(result.current.error).toBeUndefined();
  });

  it('restores a saved session on reload with the public profile', async () => {
    const { client } = fakeClient({ session: DID });
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current.user).toEqual({
      did: DID, handle: 'vkt5451.bsky.social', displayName: 'Vincent', avatar: 'https://cdn.bsky.app/a.jpg',
    });
  });

  it("keeps the session's DID even if the profile lookup disagrees", async () => {
    const { client } = fakeClient({ session: DID });
    const { result } = renderAuth(client, async () => ({ did: 'did:plc:someone-else', handle: 'x.bsky.social' }));
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current.user?.did).toBe(DID);
  });

  it('still signs in when Bluesky profiles are unreachable, using the DID as the handle', async () => {
    const { client } = fakeClient({ session: DID });
    const { result } = renderAuth(client, async () => { throw new TypeError('Failed to fetch'); });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current.user).toEqual({ did: DID, handle: DID });
  });

  it('explains a cancelled login when the redirect comes back with access_denied', async () => {
    const cancelled = new OAuthCallbackError(new URLSearchParams({ error: 'access_denied' }), 'The user rejected the request');
    const { client } = fakeClient({ initError: cancelled });
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(result.current.error).toBe('Login was cancelled. Log in to play.');
  });

  it('login sends the handle to the client, which redirects to Bluesky', async () => {
    const { client } = fakeClient();
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    void result.current.login('vkt5451.bsky.social');
    await waitFor(() => expect(client.signIn).toHaveBeenCalledWith('vkt5451.bsky.social'));
  });

  it('login rejects with a player-facing message for an unknown handle or a network failure', async () => {
    for (const [cause, message] of [
      [new Error('Failed to resolve identity: nobody.invalid'), "We couldn't find that Bluesky handle"],
      [new Error('Unable to resolve identity', { cause: new TypeError('Failed to fetch') }), "Couldn't reach Bluesky"],
    ] as const) {
      const { client } = fakeClient({ signInError: cause });
      const { result, unmount } = renderAuth(client);
      await waitFor(() => expect(result.current.status).toBe('signed-out'));
      await expect(result.current.login('nobody.invalid')).rejects.toThrow(message);
      unmount();
    }
  });

  it('logout revokes the session and returns to the gate', async () => {
    const { client } = fakeClient({ session: DID });
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await act(() => result.current.logout());
    expect(client.signOut).toHaveBeenCalledWith(DID);
    expect(result.current.status).toBe('signed-out');
    expect(result.current.user).toBeUndefined();
  });

  it('still signs out locally if revoking the token fails, without logging anything', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = fakeClient({ session: DID });
    client.signOut.mockRejectedValueOnce(new Error('revoke failed: token=secret'));
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await act(() => result.current.logout());
    expect(result.current.status).toBe('signed-out');
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('signs out when the session ends elsewhere (expiry or logout in another tab)', async () => {
    const { client, deleteSession } = fakeClient({ session: DID });
    const { result } = renderAuth(client);
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    act(() => deleteSession(DID));
    expect(result.current.status).toBe('signed-out');
  });

  it('ignores deletion events for other sessions, as seen during a successful sign-in', async () => {
    const { client, deleteSession } = fakeClient({ session: DID });
    const { result } = renderAuth(client);
    act(() => deleteSession(DID)); // before init() has finished
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    act(() => deleteSession('did:plc:old-session'));
    expect(result.current.status).toBe('signed-in');
  });

  it('runs init() once even when React mounts effects twice (StrictMode)', async () => {
    const { client } = fakeClient({ session: DID });
    const { result, rerender } = renderAuth(client);
    rerender();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    rerender();
    // The real client additionally shares one init() promise per page (lib/atproto/oauth.ts).
    expect(client.init).toHaveBeenCalledTimes(1);
  });
});

describe('classifyAuthError', () => {
  it('maps library errors onto the cases the gate explains', () => {
    expect(classifyAuthError(new OAuthCallbackError(new URLSearchParams({ error: 'access_denied' })))).toBe('cancelled');
    expect(classifyAuthError(new OAuthCallbackError(new URLSearchParams({ error: 'server_error' })))).toBe('failed');
    expect(classifyAuthError(new Error('Handle "x.test" does not resolve to a DID'))).toBe('unknown-handle');
    expect(classifyAuthError(new TypeError('NetworkError when attempting to fetch resource.'))).toBe('network');
    expect(classifyAuthError(new TypeError('Load failed'))).toBe('network'); // Safari
    // How the library actually reports an unreachable handle resolver:
    expect(classifyAuthError(new Error('Failed to resolve identity: vkt5451.bsky.social', { cause: new TypeError('Failed to fetch') }))).toBe('network');
    expect(classifyAuthError(new AuthError('cancelled'))).toBe('cancelled');
    expect(classifyAuthError('weird')).toBe('failed');
  });
});

describe('LoginGate with real auth errors', () => {
  it('shows the error from a returning redirect until the player tries again', async () => {
    const onLogin = vi.fn(() => new Promise<void>(() => {}));
    const { rerender } = render(<LoginGate status="loading" onLogin={onLogin} />);
    rerender(<LoginGate status="signed-out" onLogin={onLogin} error="Login was cancelled. Log in to play." />);
    expect(screen.getByRole('alert').textContent).toBe('Login was cancelled. Log in to play.');

    fireEvent.change(screen.getByLabelText('Bluesky handle'), { target: { value: 'vkt5451.bsky.social' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Log in with Bluesky' }));
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the AuthError message when login cannot start', async () => {
    const onLogin = vi.fn().mockRejectedValue(new AuthError('unknown-handle'));
    render(<LoginGate status="signed-out" onLogin={onLogin} />);
    fireEvent.change(screen.getByLabelText('Bluesky handle'), { target: { value: 'nobody.invalid' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Log in with Bluesky' }));
    });
    expect(screen.getByRole('alert').textContent).toContain("couldn't find that Bluesky handle");
  });
});
