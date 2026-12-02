import { useState } from 'react';
import type { FormEvent } from 'react';
import type { AuthStatus } from '../../types';
import { AuthError } from '../../lib/atproto/oauth';

interface LoginGateProps {
  status: AuthStatus;
  onLogin: (handle: string) => Promise<void>;
  /** Why the last login didn't finish, for example the player cancelled on Bluesky. */
  error?: string;
}

export function LoginGate({ status, onLogin, error: initialError }: LoginGateProps) {
  const [handle, setHandle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  // The error from a returning login redirect arrives after the gate first renders,
  // so show it until the player tries again rather than copying it into state.
  const [triedAgain, setTriedAgain] = useState(false);
  const shownError = error || (triedAgain ? '' : initialError ?? '');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    // people usually paste their handle with the @
    const cleaned = handle.trim().replace(/^@/, '');
    if (!cleaned) {
      setError('Enter your Bluesky handle first.');
      return;
    }

    setError('');
    setTriedAgain(true);
    setSubmitting(true);
    try {
      // On success the page navigates to Bluesky, so the button stays disabled.
      await onLogin(cleaned);
    } catch (err) {
      // AuthError messages are written for players; anything else gets the generic one.
      setError(err instanceof AuthError ? err.message : "Couldn't log you in. Check your handle and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay login-gate" role="dialog" aria-modal="true" aria-labelledby="login-title">
      <div className="modal-content login-card">
        <h2 id="login-title" className="modal-title">Log in to play</h2>

        {status === 'loading' ? (
          <p className="login-notice">Checking if you're logged in...</p>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <label htmlFor="login-handle">Bluesky handle</label>
            <input
              id="login-handle"
              type="text"
              placeholder="you.bsky.social"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
            />
            {shownError && <p className="login-error" role="alert">{shownError}</p>}
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Logging in...' : 'Log in with Bluesky'}
            </button>
            <p className="login-notice">Your results are published publicly to your Bluesky account.</p>
          </form>
        )}
      </div>
    </div>
  );
}
