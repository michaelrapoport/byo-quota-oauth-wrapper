import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from '../../web/src/api/client';
import { AuthGate } from '../../web/src/components/AuthGate';
import type { AuthStatus } from '../../web/src/types';

vi.mock('../../web/src/api/client', async () => {
  const actual = await vi.importActual<typeof import('../../web/src/api/client')>(
    '../../web/src/api/client',
  );
  return {
    ...actual,
    startAuth: vi.fn(),
    getAuthStatus: vi.fn(),
    logout: vi.fn(),
  };
});

describe('AuthGate Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('starts PKCE sign-in and shows fallback consent link when unauthenticated', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=test-state';

    vi.mocked(apiClient.startAuth).mockResolvedValue({ authUrl });
    const initialStatus: AuthStatus = {
      authenticated: false,
      userEmail: null,
      selectedProjectId: null,
      selectedLocation: null,
      authInProgress: false,
      authError: null,
      oauthConfigured: true,
    };
    const inProgressStatus: AuthStatus = {
      ...initialStatus,
      authInProgress: true,
    };
    vi.mocked(apiClient.getAuthStatus).mockResolvedValue(inProgressStatus);

    const onStatusChange = vi.fn();
    render(<AuthGate status={initialStatus} onStatusChange={onStatusChange} />);

    await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));

    await waitFor(() => {
      expect(apiClient.startAuth).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith(authUrl, '_blank', 'noopener,noreferrer');
      expect(onStatusChange).toHaveBeenCalledWith(inProgressStatus);
    });

    expect(screen.getByRole('link', { name: 'Open Google sign-in page' })).toHaveAttribute(
      'href',
      authUrl,
    );
    openSpy.mockRestore();
  });

  it('renders user email and triggers logout when authenticated', async () => {
    const user = userEvent.setup();
    const signedInStatus: AuthStatus = {
      authenticated: true,
      userEmail: 'researcher@example.com',
      selectedProjectId: null,
      selectedLocation: null,
      authInProgress: false,
      authError: null,
      oauthConfigured: true,
    };
    const signedOutStatus: AuthStatus = {
      ...signedInStatus,
      authenticated: false,
      userEmail: null,
    };

    vi.mocked(apiClient.logout).mockResolvedValue();
    vi.mocked(apiClient.getAuthStatus).mockResolvedValue(signedOutStatus);

    const onStatusChange = vi.fn();
    render(<AuthGate status={signedInStatus} onStatusChange={onStatusChange} />);

    expect(screen.getByText('researcher@example.com')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(apiClient.logout).toHaveBeenCalledTimes(1);
      expect(onStatusChange).toHaveBeenCalledWith(signedOutStatus);
    });
  });
});
