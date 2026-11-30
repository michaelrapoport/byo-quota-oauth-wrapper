import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from '../../web/src/api/client';
import { ChatWorkspace } from '../../web/src/components/ChatWorkspace';

vi.mock('../../web/src/api/client', async () => {
  const actual = await vi.importActual<typeof import('../../web/src/api/client')>(
    '../../web/src/api/client',
  );
  return {
    ...actual,
    streamChat: vi.fn(),
  };
});

describe('ChatWorkspace Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('streams model text and displays token usage badge', async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.streamChat).mockImplementation(async (params) => {
      params.onText('Hello from ');
      params.onText('Vertex AI!');
      params.onDone({
        usage: {
          promptTokenCount: 12,
          candidatesTokenCount: 8,
          totalTokenCount: 20,
        },
      });
    });

    render(
      <ChatWorkspace
        projectId="demo-user-project"
        location="us-central1"
        onChangeProject={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText('Prompt'), 'Explain BYO quota');
    await user.click(screen.getByRole('button', { name: 'Send Prompt' }));

    await waitFor(() => {
      expect(screen.getByText('Hello from Vertex AI!')).toBeInTheDocument();
      expect(screen.getByTestId('usage-badge')).toHaveTextContent('12 in / 8 out (20 total)');
    });
  });

  it('renders actionable SERVICE_DISABLED error banner with Console link', async () => {
    const user = userEvent.setup();
    const actionUrl =
      'https://console.developers.google.com/apis/api/aiplatform.googleapis.com/overview?project=demo-user-project';

    vi.mocked(apiClient.streamChat).mockImplementation(async (params) => {
      params.onError({
        status: 403,
        code: 'SERVICE_DISABLED',
        message: 'Vertex AI API is not enabled on project "demo-user-project".',
        remediation: 'Enable aiplatform.googleapis.com in Cloud Console.',
        actionUrl,
      });
    });

    render(
      <ChatWorkspace
        projectId="demo-user-project"
        location="us-central1"
        onChangeProject={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText('Prompt'), 'Test prompt');
    await user.click(screen.getByRole('button', { name: 'Send Prompt' }));

    const banner = await screen.findByTestId('vertex-error-banner');
    expect(banner).toHaveTextContent('SERVICE_DISABLED');
    expect(screen.getByRole('link', { name: 'Open Google Cloud Console' })).toHaveAttribute(
      'href',
      actionUrl,
    );
  });
});
