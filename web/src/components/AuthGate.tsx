import { useEffect, useState } from 'react';
import { getAuthStatus, logout, startAuth } from '../api/client';
import type { AuthStatus } from '../types';

export interface AuthGateProps {
  status: AuthStatus;
  onStatusChange: (next: AuthStatus) => void;
}

export function AuthGate({ status, onStatusChange }: AuthGateProps) {
  const [starting, setStarting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);

  useEffect(() => {
    if (status.authenticated) {
      setPolling(false);
      setAuthUrl(null);
      return;
    }

    if (!polling && !status.authInProgress) {
      return;
    }

    const timer = window.setInterval(async () => {
      try {
        const next = await getAuthStatus();
        onStatusChange(next);
        if (next.authenticated || (!next.authInProgress && next.authError)) {
          setPolling(false);
        }
      } catch {
        // Keep polling transiently in case user tab switch causes brief pause.
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [polling, status.authenticated, status.authInProgress, onStatusChange]);

  const handleSignIn = async () => {
    setLocalError(null);
    setStarting(true);
    try {
      const result = await startAuth();
      setAuthUrl(result.authUrl);
      setPolling(true);
      window.open(result.authUrl, '_blank', 'noopener,noreferrer');
      const next = await getAuthStatus();
      onStatusChange(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not start Google OAuth flow.');
      setPolling(false);
    } finally {
      setStarting(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    setLocalError(null);
    try {
      await logout();
      const next = await getAuthStatus();
      onStatusChange(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Sign-out failed.');
    } finally {
      setSigningOut(false);
    }
  };

  if (status.authenticated) {
    return (
      <div className="auth-bar" data-testid="auth-bar-authenticated">
        <div className="auth-identity">
          <span className="status-dot status-dot--ok" aria-hidden="true" />
          <span className="auth-email">{status.userEmail ?? 'Signed-in Google Account'}</span>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleSignOut}
          disabled={signingOut}
        >
          {signingOut ? 'Signing out...' : 'Sign out'}
        </button>
      </div>
    );
  }

  const combinedError = localError || status.authError;

  return (
    <section className="card auth-gate" aria-label="Google Sign-In">
      <div className="card-header">
        <h2>Sign in with your Google Account</h2>
        <p className="muted">
          OAuth 2.0 + PKCE runs locally on <code>127.0.0.1</code>. Your refresh and access tokens
          never leave the local server or enter browser storage.
        </p>
      </div>

      {!status.oauthConfigured && (
        <div className="banner banner--warning" role="alert">
          <strong>OAuth Client Not Configured:</strong> Set <code>BYO_OAUTH_CLIENT_ID</code>{' '}
          (and optional <code>BYO_OAUTH_CLIENT_SECRET</code>) or place an{' '}
          <code>oauth-client.json</code> Desktop Client file in the project root before signing in.
        </div>
      )}

      {combinedError && (
        <div className="banner banner--error" role="alert">
          <strong>Sign-in issue:</strong> {combinedError}
        </div>
      )}

      <div className="auth-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleSignIn}
          disabled={starting || !status.oauthConfigured}
        >
          {starting
            ? 'Starting OAuth flow...'
            : polling || status.authInProgress
              ? 'Waiting for Google consent...'
              : 'Sign in with Google'}
        </button>
      </div>

      {(polling || status.authInProgress) && (
        <div className="banner banner--info" role="status">
          <p>
            Complete Google sign-in in the newly opened browser tab. This page will advance
            automatically once authorization finishes.
          </p>
          {authUrl && (
            <p className="auth-fallback-link">
              Popup blocked?{' '}
              <a href={authUrl} target="_blank" rel="noopener noreferrer">
                Open Google sign-in page
              </a>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
