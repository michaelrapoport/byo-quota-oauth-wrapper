import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OAuth2Client } from 'google-auth-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, LOCAL_SESSION_COOKIE } from '../../server/src/app.js';
import {
  generateCodeChallenge,
  PkceAuthManager,
} from '../../server/src/auth/pkceFlow.js';
import { loadSession } from '../../server/src/auth/tokenStore.js';
import type { ServerConfig } from '../../server/src/config.js';

function createFakeIdToken(email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ email, sub: '1234567890' })).toString('base64url');
  return `${header}.${payload}.fake-signature`;
}

describe('PKCE OAuth Flow & Local BFF Security', () => {
  let tempDir: string;
  let sessionFilePath: string;
  let config: ServerConfig;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'byo-quota-pkce-'));
    sessionFilePath = path.join(tempDir, 'session.json');
    config = {
      host: '127.0.0.1',
      port: 3001,
      webOrigin: 'http://127.0.0.1:5173',
      sessionFilePath,
      oauth: {
        clientId: 'test-client-id.apps.googleusercontent.com',
        clientSecret: 'test-placeholder-client-secret',
      },
    };
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('rejects non-loopback Host headers (DNS rebinding guard)', async () => {
    const built = await buildApp({ config, staticDistDir: null });
    try {
      const badHostRes = await built.app.inject({
        method: 'GET',
        url: '/api/health',
        headers: {
          host: 'evil.attacker.example:3001',
        },
      });
      expect(badHostRes.statusCode).toBe(403);
      expect(badHostRes.json()).toMatchObject({
        error: { code: 'FORBIDDEN_HOST' },
      });

      const okHostRes = await built.app.inject({
        method: 'GET',
        url: '/api/health',
        headers: {
          host: '127.0.0.1:3001',
        },
      });
      expect(okHostRes.statusCode).toBe(200);
      expect(okHostRes.json()).toEqual({ ok: true });
    } finally {
      await built.app.close();
    }
  });

  it('enforces SameSite=Strict launch cookie and X-Local-CSRF header on /api/*', async () => {
    const built = await buildApp({ config, staticDistDir: null });
    try {
      const noCredsRes = await built.app.inject({
        method: 'GET',
        url: '/api/auth/status',
        headers: { host: '127.0.0.1:3001' },
      });
      expect(noCredsRes.statusCode).toBe(403);
      expect(noCredsRes.json()).toMatchObject({
        error: { code: 'CSRF_VALIDATION_FAILED' },
      });

      const bootstrapRes = await built.app.inject({
        method: 'GET',
        url: '/api/bootstrap',
        headers: { host: '127.0.0.1:3001' },
      });
      expect(bootstrapRes.statusCode).toBe(200);
      const { csrfToken } = bootstrapRes.json() as { csrfToken: string };
      expect(csrfToken).toBeTruthy();

      const setCookie = bootstrapRes.headers['set-cookie'];
      const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie;
      expect(cookieHeader).toContain(`${LOCAL_SESSION_COOKIE}=`);
      expect(cookieHeader).toContain('HttpOnly');
      expect(cookieHeader).toContain('SameSite=Strict');

      const cookiePair = cookieHeader!.split(';')[0]!;
      const validRes = await built.app.inject({
        method: 'GET',
        url: '/api/auth/status',
        headers: {
          host: '127.0.0.1:3001',
          cookie: cookiePair,
          'x-local-csrf': csrfToken,
        },
      });
      expect(validRes.statusCode).toBe(200);
      expect(validRes.json()).toMatchObject({
        authenticated: false,
        oauthConfigured: true,
      });
    } finally {
      await built.app.close();
    }
  });

  it('rejects OAuth callback with mismatched state without exchanging tokens', async () => {
    const getTokenMock = vi.fn();
    const generateAuthUrlMock = vi.fn(({ state, code_challenge }) => {
      return `https://accounts.google.com/o/oauth2/v2/auth?state=${state}&code_challenge=${code_challenge}`;
    });

    const authManager = new PkceAuthManager({
      oauthConfig: config.oauth,
      sessionFilePath,
      createOAuthClient: () =>
        ({
          generateAuthUrl: generateAuthUrlMock,
          getToken: getTokenMock,
        }) as unknown as OAuth2Client,
    });

    const started = await authManager.startAuth();
    try {
      expect(started.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth2callback$/);
      const callbackUrl = new URL(started.redirectUri);
      callbackUrl.searchParams.set('code', 'test-auth-code');
      callbackUrl.searchParams.set('state', 'wrong-state-value');

      const response = await fetch(callbackUrl.toString());
      expect(response.status).toBe(400);
      const html = await response.text();
      expect(html).toContain('State Validation Failed');
      expect(getTokenMock).not.toHaveBeenCalled();

      const stored = await loadSession(sessionFilePath);
      expect(stored).toBeNull();
      expect(authManager.getFlowState().lastError).toContain('state mismatch');
    } finally {
      await authManager.cancelPending();
    }
  });

  it('completes PKCE S256 exchange, persists refreshToken, and never leaks tokens in /api/auth/status', async () => {
    let capturedChallenge = '';
    const getTokenMock = vi.fn(async ({ codeVerifier }: { codeVerifier: string }) => {
      const computed = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
      expect(computed).toBe(capturedChallenge);
      return {
        tokens: {
          refresh_token: 'test-fake-refresh-token-value',
          access_token: 'test-fake-access-token-value',
          id_token: createFakeIdToken('engineer@example.com'),
        },
      };
    });

    const fetchMock = vi.fn(async () => new Response('', { status: 200 })) as unknown as typeof fetch;

    const authManager = new PkceAuthManager({
      oauthConfig: config.oauth,
      sessionFilePath,
      fetchFn: fetchMock,
      createOAuthClient: () =>
        ({
          generateAuthUrl: (opts: { state: string; code_challenge: string }) => {
            capturedChallenge = opts.code_challenge;
            expect(opts.state.length).toBeGreaterThan(10);
            expect(
              generateCodeChallenge('verify-check'),
            ).toBe(crypto.createHash('sha256').update('verify-check').digest('base64url'));
            return `https://accounts.google.com/o/oauth2/v2/auth?state=${opts.state}&code_challenge=${opts.code_challenge}`;
          },
          getToken: getTokenMock,
        }) as unknown as OAuth2Client,
    });

    const built = await buildApp({
      config,
      authManager,
      staticDistDir: null,
    });

    try {
      const startRes = await built.app.inject({
        method: 'POST',
        url: '/api/auth/start',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
      });
      expect(startRes.statusCode).toBe(200);
      const { authUrl } = startRes.json() as { authUrl: string };
      const parsedAuthUrl = new URL(authUrl);
      const state = parsedAuthUrl.searchParams.get('state')!;
      expect(state).toBeTruthy();

      // Simulate Google redirecting user back to ephemeral loopback server
      const flowState = authManager.getFlowState();
      expect(flowState.inProgress).toBe(true);

      // Extract bound redirectUri via internal startAuth? We can hit the callback via handleCallbackParams or loopback:
      // Let's retrieve the loopback port from the callback server by inspecting authManager pending or calling handleCallbackParams
      const cbResult = await authManager.handleCallbackParams({
        code: 'fake-authorization-code',
        state,
      });
      expect(cbResult.ok).toBe(true);
      expect(cbResult.statusCode).toBe(200);
      expect(getTokenMock).toHaveBeenCalledTimes(1);

      const stored = await loadSession(sessionFilePath);
      expect(stored?.refreshToken).toBe('test-fake-refresh-token-value');
      expect(stored?.userEmail).toBe('engineer@example.com');

      const statusRes = await built.app.inject({
        method: 'GET',
        url: '/api/auth/status',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
      });
      expect(statusRes.statusCode).toBe(200);
      const statusText = statusRes.body;
      expect(statusText).not.toContain('test-fake-refresh-token-value');
      expect(statusText).not.toContain('test-fake-access-token-value');
      expect(statusText).not.toContain('test-placeholder-client-secret');
      expect(statusRes.json()).toEqual({
        authenticated: true,
        userEmail: 'engineer@example.com',
        selectedProjectId: null,
        selectedLocation: null,
        authInProgress: false,
        authError: null,
        oauthConfigured: true,
      });

      const logoutRes = await built.app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
      });
      expect(logoutRes.statusCode).toBe(200);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://oauth2.googleapis.com/revoke',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(await loadSession(sessionFilePath)).toBeNull();
    } finally {
      await authManager.cancelPending();
      await built.app.close();
    }
  });
});
