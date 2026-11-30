import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';
import { OAuth2Client } from 'google-auth-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, LOCAL_SESSION_COOKIE } from '../../server/src/app.js';
import { saveSession } from '../../server/src/auth/tokenStore.js';
import type { ServerConfig } from '../../server/src/config.js';
import { createVertexClient } from '../../server/src/gcp/vertexClient.js';

describe('Vertex AI Streaming Chat Routes', () => {
  let tempDir: string;
  let sessionFilePath: string;
  let config: ServerConfig;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'byo-quota-chat-'));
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
      userEmail: 'dev@example.com',
      selectedProjectId: 'user-billing-project',
      selectedLocation: 'us-central1',
    });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('constructs @google/genai Vertex AI client with OAuth2Client and x-goog-user-project', () => {
    const oauthClient = new OAuth2Client({
      clientId: 'test-client-id.apps.googleusercontent.com',
    });
    oauthClient.setCredentials({ refresh_token: 'test-fake-refresh-token' });

    const ai = createVertexClient({
      authClient: oauthClient,
      projectId: 'user-billing-project',
      location: 'us-central1',
    });

    expect(ai.vertexai).toBe(true);
    expect(oauthClient.quotaProjectId).toBe('user-billing-project');
  });

  it('streams SSE chunks and usage metadata without leaking OAuth secrets', async () => {
    const capturedFactoryArgs: Array<{ projectId: string; location: string }> = [];

    const built = await buildApp({
      config,
      staticDistDir: null,
      vertexClientFactory: ({ authClient, projectId, location }) => {
        expect(authClient).toBeInstanceOf(OAuth2Client);
        capturedFactoryArgs.push({ projectId, location });
        return {
          models: {
            generateContentStream: vi.fn(async () => {
              async function* gen() {
                yield { text: 'Hello ' };
                yield {
                  text: 'Vertex!',
                  usageMetadata: {
                    promptTokenCount: 10,
                    candidatesTokenCount: 5,
                    totalTokenCount: 15,
                  },
                };
              }
              return gen();
            }),
          },
        } as unknown as GoogleGenAI;
      },
    });

    try {
      const res = await built.app.inject({
        method: 'POST',
        url: '/api/chat/stream',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
        payload: {
          model: 'gemini-2.5-flash',
          prompt: 'Say hello',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(capturedFactoryArgs).toEqual([
        { projectId: 'user-billing-project', location: 'us-central1' },
      ]);

      expect(res.body).not.toContain('test-fake-refresh-token');
      expect(res.body).not.toContain('test-placeholder-client-secret');
      expect(res.body).toContain('data: {"text":"Hello "}');
      expect(res.body).toContain('data: {"text":"Vertex!"}');
      expect(res.body).toContain('"done":true');
      expect(res.body).toContain('"totalTokenCount":15');
    } finally {
      await built.app.close();
    }
  });

  it('aborts upstream Vertex stream via AbortController when client disconnects', async () => {
    let capturedSignal: AbortSignal | undefined;
    let releaseStream: (() => void) | undefined;

    const built = await buildApp({
      config,
      staticDistDir: null,
      vertexClientFactory: () => {
        return {
          models: {
            generateContentStream: vi.fn(async (params: { config?: { abortSignal?: AbortSignal } }) => {
              capturedSignal = params.config?.abortSignal;
              async function* gen() {
                yield { text: 'First chunk' };
                await new Promise<void>((resolve) => {
                  releaseStream = resolve;
                  capturedSignal?.addEventListener('abort', () => resolve(), { once: true });
                });
                yield { text: 'Should not arrive' };
              }
              return gen();
            }),
          },
        } as unknown as GoogleGenAI;
      },
    });

    await built.app.listen({ host: '127.0.0.1', port: 0 });
    const address = built.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 3001;
    built.setBoundPort(port);

    try {
      const clientAbort = new AbortController();
      const response = await fetch(`http://127.0.0.1:${port}/api/chat/stream`, {
        method: 'POST',
        signal: clientAbort.signal,
        headers: {
          'Content-Type': 'application/json',
          Cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'X-Local-CSRF': built.csrfToken,
        },
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          prompt: 'Long stream',
        }),
      });

      const reader = response.body!.getReader();
      const firstRead = await reader.read();
      expect(new TextDecoder().decode(firstRead.value)).toContain('First chunk');

      clientAbort.abort();
      await reader.cancel().catch(() => undefined);

      // Allow socket close event to propagate to server AbortController
      await new Promise((r) => setTimeout(r, 80));
      expect(capturedSignal?.aborted).toBe(true);
      releaseStream?.();
    } finally {
      await built.app.close();
    }
  });

  it('maps 403 SERVICE_DISABLED and 429 RESOURCE_EXHAUSTED into actionable SSE error events', async () => {
    const generateContentStream = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(
          new Error(
            'Vertex AI API has not been used in project user-billing-project before or it is disabled. SERVICE_DISABLED',
          ),
          { status: 403 },
        ),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('RESOURCE_EXHAUSTED: Quota exceeded for quota metric'), {
          status: 429,
        }),
      );

    const built = await buildApp({
      config,
      staticDistDir: null,
      vertexClientFactory: () => {
        return {
          models: {
            generateContentStream,
          },
        } as unknown as GoogleGenAI;
      },
    });

    try {
      const disabledRes = await built.app.inject({
        method: 'POST',
        url: '/api/chat/stream',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
        payload: { model: 'gemini-2.5-flash', prompt: 'hi' },
      });

      expect(disabledRes.statusCode).toBe(200);
      expect(disabledRes.body).toContain('"code":"SERVICE_DISABLED"');
      expect(disabledRes.body).toContain(
        'https://console.developers.google.com/apis/api/aiplatform.googleapis.com/overview?project=user-billing-project',
      );

      const quotaRes = await built.app.inject({
        method: 'POST',
        url: '/api/chat/stream',
        headers: {
          host: '127.0.0.1:3001',
          cookie: `${LOCAL_SESSION_COOKIE}=${built.launchCookieValue}`,
          'x-local-csrf': built.csrfToken,
        },
        payload: { model: 'gemini-2.5-flash', prompt: 'hi' },
      });

      expect(quotaRes.statusCode).toBe(200);
      expect(quotaRes.body).toContain('"code":"RESOURCE_EXHAUSTED"');
      expect(quotaRes.body).toContain('"status":429');
    } finally {
      await built.app.close();
    }
  });
});
