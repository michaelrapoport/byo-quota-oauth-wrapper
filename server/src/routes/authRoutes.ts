import type { FastifyInstance } from 'fastify';
import type { PkceAuthManager } from '../auth/pkceFlow.js';
import { loadSession, toPublicSessionStatus } from '../auth/tokenStore.js';

export interface AuthRoutesDeps {
  authManager: PkceAuthManager;
  sessionFilePath: string;
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: AuthRoutesDeps,
): Promise<void> {
  app.post('/api/auth/start', async (_request, reply) => {
    if (!deps.authManager.isConfigured()) {
      return reply.status(400).send({
        error: {
          code: 'OAUTH_NOT_CONFIGURED',
          message:
            'OAuth Client ID is not configured on the local BFF. Set BYO_OAUTH_CLIENT_ID or provide oauth-client.json.',
        },
      });
    }

    const { authUrl } = await deps.authManager.startAuth();
    return reply.send({ authUrl });
  });

  app.get('/api/auth/status', async (_request, reply) => {
    const session = await loadSession(deps.sessionFilePath);
    const publicStatus = toPublicSessionStatus(session);
    const flowState = deps.authManager.getFlowState();

    return reply.send({
      ...publicStatus,
      authInProgress: flowState.inProgress,
      authError: flowState.lastError,
      oauthConfigured: deps.authManager.isConfigured(),
    });
  });

  app.post('/api/auth/logout', async (_request, reply) => {
    await deps.authManager.logout();
    return reply.send({ ok: true });
  });
}
