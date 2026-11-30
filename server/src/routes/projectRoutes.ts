import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PkceAuthManager } from '../auth/pkceFlow.js';
import { loadSession, updateSession } from '../auth/tokenStore.js';
import {
  checkVertexApiReadiness,
  listAccessibleProjects,
  ProjectDiscoveryError,
} from '../gcp/projects.js';

const selectProjectSchema = z.object({
  projectId: z
    .string()
    .trim()
    .min(1, 'Project ID is required.')
    .max(128, 'Project ID is too long.')
    .refine((val) => !/[\s/?#]/.test(val), 'Project ID contains invalid characters.'),
  location: z
    .string()
    .trim()
    .min(1, 'Location is required.')
    .max(64, 'Location is too long.')
    .refine((val) => !/[\s/?#]/.test(val), 'Location contains invalid characters.'),
});

export interface ProjectRoutesDeps {
  authManager: PkceAuthManager;
  sessionFilePath: string;
  fetchFn?: typeof fetch;
}

export async function registerProjectRoutes(
  app: FastifyInstance,
  deps: ProjectRoutesDeps,
): Promise<void> {
  const fetchFn = deps.fetchFn ?? fetch;

  app.get('/api/projects', async (_request, reply) => {
    const session = await loadSession(deps.sessionFilePath);
    if (!session?.refreshToken) {
      return reply.status(401).send({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Please sign in with Google before listing projects.',
        },
      });
    }

    try {
      const oauthClient = deps.authManager.createAuthorizedClient(session);
      const projects = await listAccessibleProjects(oauthClient, fetchFn);
      return reply.send({ projects });
    } catch (err) {
      if (err instanceof ProjectDiscoveryError) {
        return reply.status(err.statusCode).send({
          error: {
            code: err.code,
            message: err.message,
          },
        });
      }
      return reply.status(502).send({
        error: {
          code: 'CRM_UNAVAILABLE',
          message:
            err instanceof Error
              ? err.message
              : 'Failed to reach Cloud Resource Manager API.',
        },
      });
    }
  });

  app.post('/api/config/project', async (request, reply) => {
    const session = await loadSession(deps.sessionFilePath);
    if (!session?.refreshToken) {
      return reply.status(401).send({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Please sign in with Google before configuring a project.',
        },
      });
    }

    const parsed = selectProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'INVALID_REQUEST',
          message: parsed.error.issues[0]?.message ?? 'Invalid project configuration.',
        },
      });
    }

    const { projectId, location } = parsed.data;
    const updated = await updateSession(deps.sessionFilePath, {
      selectedProjectId: projectId,
      selectedLocation: location,
    });

    const oauthClient = deps.authManager.createAuthorizedClient(updated);
    const readiness = await checkVertexApiReadiness(oauthClient, projectId, fetchFn);

    return reply.send({
      ok: true,
      selectedProjectId: projectId,
      selectedLocation: location,
      readiness,
    });
  });

  app.get<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/readiness',
    async (request, reply) => {
      const session = await loadSession(deps.sessionFilePath);
      if (!session?.refreshToken) {
        return reply.status(401).send({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Please sign in with Google first.',
          },
        });
      }

      const projectId = request.params.projectId.trim();
      if (!projectId || /[\s/?#]/.test(projectId)) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: 'Invalid projectId parameter.',
          },
        });
      }

      const oauthClient = deps.authManager.createAuthorizedClient(session);
      const readiness = await checkVertexApiReadiness(oauthClient, projectId, fetchFn);
      return reply.send({ projectId, ...readiness });
    },
  );
}
