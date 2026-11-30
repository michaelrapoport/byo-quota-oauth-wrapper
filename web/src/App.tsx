import { useCallback, useEffect, useState } from 'react';
import { getAuthStatus, logout } from './api/client';
import { AuthGate } from './components/AuthGate';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ProjectPicker } from './components/ProjectPicker';
import type { AuthStatus, SelectProjectResult } from './types';

export function App() {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [editingProject, setEditingProject] = useState(false);

  const refreshStatus = useCallback(async () => {
    setBootError(null);
    try {
      const next = await getAuthStatus();
      setStatus(next);
    } catch (err) {
      setBootError(
        err instanceof Error ? err.message : 'Unable to connect to local 127.0.0.1 BFF.',
      );
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handleProjectConfigured = (result: SelectProjectResult) => {
    setStatus((prev) =>
      prev
        ? {
            ...prev,
            selectedProjectId: result.selectedProjectId,
            selectedLocation: result.selectedLocation,
          }
        : prev,
    );
    if (result.readiness.status !== 'disabled') {
      setEditingProject(false);
    }
  };

  const handleRequireReauth = async () => {
    try {
      await logout();
    } finally {
      await refreshStatus();
    }
  };

  const step = !status?.authenticated
    ? 1
    : !status.selectedProjectId || editingProject
      ? 2
      : 3;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <h1>BYO-Quota OAuth Wrapper</h1>
          <p className="brand-subtitle">
            Per-user Google OAuth 2.0 + PKCE &rarr; Vertex AI (<code>x-goog-user-project</code>)
          </p>
        </div>

        <nav className="stepper" aria-label="Setup Progress">
          <span className={`step-pill ${step === 1 ? 'step-pill--active' : step > 1 ? 'step-pill--done' : ''}`}>
            1. Sign In
          </span>
          <span className={`step-pill ${step === 2 ? 'step-pill--active' : step > 2 ? 'step-pill--done' : ''}`}>
            2. Project &amp; Region
          </span>
          <span className={`step-pill ${step === 3 ? 'step-pill--active' : ''}`}>
            3. Vertex AI Chat
          </span>
        </nav>

        {status?.authenticated && (
          <AuthGate status={status} onStatusChange={setStatus} />
        )}
      </header>

      <main className="app-main">
        {bootError && (
          <div className="banner banner--error" role="alert">
            <strong>Local BFF Connection Error:</strong> {bootError}{' '}
            <button type="button" className="btn btn-secondary" onClick={() => void refreshStatus()}>
              Retry
            </button>
          </div>
        )}

        {!status && !bootError && (
          <section className="card">
            <p className="muted">Connecting to local 127.0.0.1 BFF...</p>
          </section>
        )}

        {status && !status.authenticated && (
          <AuthGate status={status} onStatusChange={setStatus} />
        )}

        {status && status.authenticated && (!status.selectedProjectId || editingProject) && (
          <>
            <ProjectPicker
              selectedProjectId={status.selectedProjectId}
              selectedLocation={status.selectedLocation}
              onConfigured={handleProjectConfigured}
            />
            {status.selectedProjectId && editingProject && (
              <div className="continue-row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditingProject(false)}
                >
                  Continue to Workspace ({status.selectedProjectId}) &rarr;
                </button>
              </div>
            )}
          </>
        )}

        {status && status.authenticated && status.selectedProjectId && !editingProject && (
          <ChatWorkspace
            projectId={status.selectedProjectId}
            location={status.selectedLocation ?? 'us-central1'}
            onChangeProject={() => setEditingProject(true)}
            onRequireReauth={() => void handleRequireReauth()}
          />
        )}
      </main>
    </div>
  );
}

export default App;
