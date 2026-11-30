import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OAuth2Client } from 'google-auth-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, LOCAL_SESSION_COOKIE } from '../../server/src/app.js';
import { saveSession } from '../../server/src/auth/tokenStore.js';
import type { ServerConfig } from '../../server/src/config.js';

describe('Cloud Resource Manager Project Discovery & Config', () => {
  let tempDir: string;
  let sessionFilePath: string;
  let config: ServerConfig;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'byo-quota-projects-'));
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

    await saveSession(sessionFilePath, {
      refreshToken: 'test-fake-refresh-token',
      userEmail: 'analyst@example.com',
    });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('queries Cloud Resource Manager v3 projects:search and filters ACTIVE projects', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('projects:search') && !url.includes('pageToken=page2')) {
        return new Response(
          JSON.stringify({
            projects: [
              {
                name: 'projects/111111111111',
                projectId: 'zeta-analytics',
                displayName: 'Zeta Analytics',
                state: 'ACTIVE',
              },
              {
                name: 'projects/222222222222',
                projectId: 'deleted-sandbox',
                displayName: 'Deleted Sandbox',
                state: 'DELETE_REQUESTED',
              },
            ],
            nextPageToken: 'page2',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('pageToken=page2')) {
        return new Response(
          JSON.stringify({
            projects: [
              {
                name: 'projects/333333333333',
                projectId: 'alpha-ml-prod',
                displayName: 'Alpha ML Prod',
                state: 'ACTIVE',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    const built = await buildApp({
      config,
      staticDistDir: null,
      fetchFn: fetchMock,
      createOAuthClient: () =>
        ({
          setCredentials: vi.fn(),
          getAccessToken: vi.fn(async () => ({ token: 'test-fake-access-token' })),
        }) as unknown as OAuth2Client,
    });

    try {
      const res = await built.app.inject({
        method: 'GET',
        url: '/api/projects',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        projects: [
          {
            projectId: 'alpha-ml-prod',
            displayName: 'Alpha ML Prod',
            projectNumber: '333333333333',
          },
          {
            projectId: 'zeta-analytics',
            displayName: 'Zeta Analytics',
            projectNumber: '111111111111',
          },
        ],
      });
    } finally {
      await built.app.close();
    }
  });

  it('handles 403 from Cloud Resource Manager gracefully with manual fallback hint', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'Caller lacks resourcemanager.projects.search permission.',
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const built = await buildApp({
      config,
      staticDistDir: null,
      fetchFn: fetchMock,
      createOAuthClient: () =>
        ({
          setCredentials: vi.fn(),
          getAccessToken: vi.fn(async () => ({ token: 'test-fake-access-token' })),
        }) as unknown as OAuth2Client,
    });

    try {
      const res = await built.app.inject({
        method: 'GET',
        url: '/api/projects',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
      });

      expect(res.statusCode).toBe(403);
      const body = res.json() as { error: { code: string; message: string } };
      expect(body.error.code).toBe('PERMISSION_DENIED');
      expect(body.error.message).toContain('manually');
    } finally {
      await built.app.close();
    }
  });

  it('persists selected project and returns disabled readiness banner info when aiplatform API is off', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ state: 'DISABLED' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const built = await buildApp({
      config,
      staticDistDir: null,
      fetchFn: fetchMock,
      createOAuthClient: () =>
        ({
          setCredentials: vi.fn(),
          getAccessToken: vi.fn(async () => ({ token: 'test-fake-access-token' })),
        }) as unknown as OAuth2Client,
    });

    try {
      const res = await built.app.inject({
        method: 'POST',
        url: '/api/config/project',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
        payload: {
          projectId: 'team-sandbox-123',
          location: 'europe-west1',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        ok: true,
        selectedProjectId: 'team-sandbox-123',
        selectedLocation: 'europe-west1',
        readiness: {
          status: 'disabled',
          enableUrl:
            'https://console.developers.google.com/apis/api/aiplatform.googleapis.com/overview?project=team-sandbox-123',
          message: 'Vertex AI API (aiplatform.googleapis.com) is DISABLED on project "team-sandbox-123".',
        },
      });
    } finally {
      await built.app.close();
    }
  });
});
