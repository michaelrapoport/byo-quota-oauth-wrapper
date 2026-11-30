import { useCallback, useEffect, useMemo, useState } from 'react';
import { BffApiError, listProjects, selectProjectConfig } from '../api/client';
import {
  VERTEX_LOCATIONS,
  type GcpProject,
  type SelectProjectResult,
  type VertexApiReadiness,
} from '../types';

export interface ProjectPickerProps {
  selectedProjectId: string | null;
  selectedLocation: string | null;
  onConfigured: (result: SelectProjectResult) => void;
}

export function ProjectPicker({
  selectedProjectId,
  selectedLocation,
  onConfigured,
}: ProjectPickerProps) {
  const [projects, setProjects] = useState<GcpProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [chosenProjectId, setChosenProjectId] = useState(selectedProjectId ?? '');
  const [manualProjectId, setManualProjectId] = useState(selectedProjectId ?? '');
  const [useManualMode, setUseManualMode] = useState(false);
  const [location, setLocation] = useState(selectedLocation ?? 'us-central1');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<VertexApiReadiness | null>(null);

  const fetchProjects = useCallback(async () => {
    setLoadingProjects(true);
    setLoadError(null);
    try {
      const items = await listProjects();
      setProjects(items);
      if (items.length === 0) {
        setUseManualMode(true);
      } else if (!chosenProjectId && !selectedProjectId) {
        setChosenProjectId(items[0].projectId);
      }
    } catch (err) {
      if (err instanceof BffApiError) {
        setLoadError(err.message);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Failed to load GCP projects.');
      }
      setUseManualMode(true);
    } finally {
      setLoadingProjects(false);
    }
  }, [chosenProjectId, selectedProjectId]);

  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return projects;
    }
    return projects.filter(
      (p) =>
        p.projectId.toLowerCase().includes(q) ||
        p.displayName.toLowerCase().includes(q) ||
        p.projectNumber.includes(q),
    );
  }, [projects, searchQuery]);

  const effectiveProjectId = (useManualMode ? manualProjectId : chosenProjectId).trim();

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveProjectId) {
      setSaveError('Please select a GCP project or enter a manual Project ID.');
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const result = await selectProjectConfig(effectiveProjectId, location);
      setReadiness(result.readiness);
      onConfigured(result);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save GCP project configuration.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card project-picker" aria-label="GCP Project & Quota Configuration">
      <div className="card-header row-between">
        <div>
          <h2>Select Billing &amp; Quota Project</h2>
          <p className="muted">
            Vertex AI requests are billed to your chosen project via{' '}
            <code>x-goog-user-project</code>.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => void fetchProjects()}
          disabled={loadingProjects}
        >
          {loadingProjects ? 'Refreshing...' : 'Refresh Projects'}
        </button>
      </div>

      {loadError && (
        <div className="banner banner--warning" role="alert">
          <strong>Project Discovery Notice:</strong> {loadError}
        </div>
      )}

      <form onSubmit={handleSave} className="picker-form">
        <div className="mode-toggle" role="tablist" aria-label="Project selection mode">
          <button
            type="button"
            role="tab"
            aria-selected={!useManualMode}
            className={`tab-btn ${!useManualMode ? 'tab-btn--active' : ''}`}
            onClick={() => setUseManualMode(false)}
          >
            Accessible Projects ({projects.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={useManualMode}
            className={`tab-btn ${useManualMode ? 'tab-btn--active' : ''}`}
            onClick={() => setUseManualMode(true)}
          >
            Manual Project ID
          </button>
        </div>

        {!useManualMode ? (
          <div className="field-group">
            <label htmlFor="project-search">Search accessible projects</label>
            <input
              id="project-search"
              type="search"
              className="input"
              placeholder="Filter by project name or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

            {loadingProjects ? (
              <p className="muted">Querying Cloud Resource Manager...</p>
            ) : filteredProjects.length === 0 ? (
              <div className="empty-state">
                <p className="muted">
                  No matching projects found. Switch to <strong>Manual Project ID</strong> if your
                  IAM role grants Vertex AI access without project listing permissions.
                </p>
              </div>
            ) : (
              <div className="project-list" role="listbox" aria-label="GCP Projects">
                {filteredProjects.map((project) => {
                  const isSelected = chosenProjectId === project.projectId;
                  return (
                    <button
                      key={project.projectId}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`project-option ${isSelected ? 'project-option--selected' : ''}`}
                      onClick={() => {
                        setChosenProjectId(project.projectId);
                        setManualProjectId(project.projectId);
                      }}
                    >
                      <span className="project-option__name">{project.displayName}</span>
                      <span className="project-option__id">{project.projectId}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="field-group">
            <label htmlFor="manual-project-id">Manual GCP Project ID</label>
            <input
              id="manual-project-id"
              type="text"
              className="input"
              placeholder="e.g. my-team-vertex-project"
              value={manualProjectId}
              onChange={(e) => setManualProjectId(e.target.value)}
            />
            <p className="field-hint">
              Use this if you have <code>roles/aiplatform.user</code> on a project that does not
              appear in Cloud Resource Manager search.
            </p>
          </div>
        )}

        <div className="field-group">
          <label htmlFor="vertex-location">Vertex AI Region</label>
          <select
            id="vertex-location"
            className="input"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          >
            {VERTEX_LOCATIONS.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.label}
              </option>
            ))}
          </select>
        </div>

        {saveError && (
          <div className="banner banner--error" role="alert">
            {saveError}
          </div>
        )}

        {readiness && readiness.status === 'disabled' && (
          <div className="banner banner--error" role="alert" data-testid="api-disabled-banner">
            <strong>Vertex AI API Disabled:</strong>{' '}
            {readiness.message ?? 'aiplatform.googleapis.com is not enabled on this project.'}{' '}
            <a href={readiness.enableUrl} target="_blank" rel="noopener noreferrer">
              Enable Vertex AI API in Cloud Console
            </a>
          </div>
        )}

        {readiness && readiness.status === 'enabled' && (
          <div className="banner banner--success" role="status">
            <strong>Ready:</strong> Vertex AI API is enabled on <code>{effectiveProjectId}</code>.
          </div>
        )}

        {readiness && readiness.status === 'unknown' && (
          <div className="banner banner--info" role="status">
            <strong>Readiness Check:</strong> {readiness.message}{' '}
            <a href={readiness.enableUrl} target="_blank" rel="noopener noreferrer">
              Verify API status in Cloud Console
            </a>
          </div>
        )}

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={saving || !effectiveProjectId}>
            {saving ? 'Saving configuration...' : 'Use Selected Project'}
          </button>
        </div>
      </form>
    </section>
  );
}
