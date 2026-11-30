import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from '../../web/src/api/client';
import { ProjectPicker } from '../../web/src/components/ProjectPicker';

vi.mock('../../web/src/api/client', async () => {
  const actual = await vi.importActual<typeof import('../../web/src/api/client')>(
    '../../web/src/api/client',
  );
  return {
    ...actual,
    listProjects: vi.fn(),
    selectProjectConfig: vi.fn(),
  };
});

describe('ProjectPicker Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('filters accessible GCP projects and submits selected project + region', async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.listProjects).mockResolvedValue([
      { projectId: 'alpha-prod-101', displayName: 'Alpha Prod', projectNumber: '101' },
      { projectId: 'beta-sandbox-202', displayName: 'Beta Sandbox', projectNumber: '202' },
    ]);
    vi.mocked(apiClient.selectProjectConfig).mockResolvedValue({
      ok: true,
      selectedProjectId: 'beta-sandbox-202',
      selectedLocation: 'europe-west1',
      readiness: {
        status: 'enabled',
        enableUrl:
          'https://console.developers.google.com/apis/api/aiplatform.googleapis.com/overview?project=beta-sandbox-202',
      },
    });

    const onConfigured = vi.fn();
    render(
      <ProjectPicker
        selectedProjectId={null}
        selectedLocation={null}
        onConfigured={onConfigured}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Alpha Prod')).toBeInTheDocument();
      expect(screen.getByText('Beta Sandbox')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText('Search accessible projects'), 'Beta');
    expect(screen.queryByText('Alpha Prod')).not.toBeInTheDocument();
    expect(screen.getByText('Beta Sandbox')).toBeInTheDocument();

    await user.click(screen.getByRole('option', { name: /Beta Sandbox/i }));
    await user.selectOptions(screen.getByLabelText('Vertex AI Region'), 'europe-west1');
    await user.click(screen.getByRole('button', { name: 'Use Selected Project' }));

    await waitFor(() => {
      expect(apiClient.selectProjectConfig).toHaveBeenCalledWith(
        'beta-sandbox-202',
        'europe-west1',
      );
      expect(onConfigured).toHaveBeenCalledTimes(1);
    });
  });

  it('falls back to manual project ID input and displays API-disabled banner with enable URL', async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.listProjects).mockRejectedValue(
      new apiClient.BffApiError(403, {
        code: 'PERMISSION_DENIED',
        message: 'Listing denied. Enter Project ID manually.',
      }),
    );

    const enableUrl =
      'https://console.developers.google.com/apis/api/aiplatform.googleapis.com/overview?project=manual-team-proj';

    vi.mocked(apiClient.selectProjectConfig).mockResolvedValue({
      ok: true,
      selectedProjectId: 'manual-team-proj',
      selectedLocation: 'us-central1',
      readiness: {
        status: 'disabled',
        enableUrl,
        message: 'Vertex AI API (aiplatform.googleapis.com) is DISABLED on project "manual-team-proj".',
      },
    });

    const onConfigured = vi.fn();
    render(
      <ProjectPicker
        selectedProjectId={null}
        selectedLocation={null}
        onConfigured={onConfigured}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Listing denied\. Enter Project ID manually\./i)).toBeInTheDocument();
    });

    const manualInput = screen.getByLabelText('Manual GCP Project ID');
    await user.type(manualInput, 'manual-team-proj');
    await user.click(screen.getByRole('button', { name: 'Use Selected Project' }));

    await waitFor(() => {
      expect(apiClient.selectProjectConfig).toHaveBeenCalledWith(
        'manual-team-proj',
        'us-central1',
      );
    });

    const disabledBanner = await screen.findByTestId('api-disabled-banner');
    expect(disabledBanner).toHaveTextContent('Vertex AI API Disabled');
    const enableLink = screen.getByRole('link', { name: 'Enable Vertex AI API in Cloud Console' });
    expect(enableLink).toHaveAttribute('href', enableUrl);
  });
});
