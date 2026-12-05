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
    <div className="modal-overlay login-gate" role="dialog" aria-modal="true" aria-label="Log in to play">
      <div className="modal-content login-card">
        <h2 id="login-title" className="modal-title">Sign In to Play on Bluesky Xword</h2>

        <div className="login-emblem" aria-hidden="true">
          <svg className="login-butterfly" viewBox="0 0 600 530" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
            <path d="m135.72 44.03c66.496 49.921 138.02 151.14 164.28 205.46 26.262-54.316 97.782-155.54 164.28-205.46 47.98-36.021 125.72-63.892 125.72 24.795 0 17.712-10.155 148.79-16.111 170.07-20.703 73.984-96.144 92.854-163.25 81.433 117.3 19.964 147.14 86.092 82.697 152.22-122.39 125.59-175.91-31.511-189.63-71.766-2.514-7.3797-3.6904-10.832-3.7077-7.8964-0.0174-2.9357-1.1937 0.51669-3.7077 7.8964-13.714 40.255-67.233 197.36-189.63 71.766-64.444-66.128-34.605-132.26 82.697-152.22-67.108 11.421-142.55-7.4491-163.25-81.433-5.9562-21.282-16.111-152.36-16.111-170.07 0-88.687 77.742-60.816 125.72-24.795z" />
          </svg>
        </div>

        {status === 'loading' ? (
          <p className="login-notice">Checking if you're logged in...</p>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <label htmlFor="login-handle">Bluesky handle</label>
            <div className="login-input-wrap">
              <span className="login-at-prefix" aria-hidden="true">@</span>
              <input
                id="login-handle"
                type="text"
                placeholder="your_handle.bsky.social"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
              />
            </div>
            {shownError && <p className="login-error" role="alert">{shownError}</p>}
            <button
              type="submit"
              className="btn btn-login"
              aria-label={submitting ? 'Logging in...' : 'Log in with Bluesky'}
              disabled={submitting}
            >
              {submitting ? 'Logging in...' : 'Log In via Bluesky'}
            </button>
            <p className="login-notice">Your results are published publicly to your Bluesky account.</p>
          </form>
        )}
      </div>
    </div>
  );
}
