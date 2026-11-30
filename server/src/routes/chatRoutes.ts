import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PkceAuthManager } from '../auth/pkceFlow.js';
import { loadSession } from '../auth/tokenStore.js';
import {
  createVertexClient,
  mapVertexError,
  type VertexClientFactory,
} from '../gcp/vertexClient.js';

const chatMessageSchema = z.object({
  role: z.enum(['user', 'model']),
  text: z.string().min(1).max(100_000),
});

const chatStreamSchema = z
  .object({
    model: z.string().trim().min(1).max(128).default('gemini-2.5-flash'),
    prompt: z.string().trim().min(1).max(100_000).optional(),
    messages: z.array(chatMessageSchema).min(1).max(100).optional(),
    systemInstruction: z.string().trim().max(20_000).optional(),
  })
  .refine(
    (data) => Boolean(data.prompt) || (Array.isArray(data.messages) && data.messages.length > 0),
    { message: 'Either prompt or messages must be provided.' },
  );

export interface UsageSummary {
  promptTokenCount: number;
  candidatesTokenCount: number;
  totalTokenCount: number;
}

export interface ChatRoutesDeps {
  authManager: PkceAuthManager;
  sessionFilePath: string;
  vertexClientFactory?: VertexClientFactory;
}

export async function registerChatRoutes(
  app: FastifyInstance,
  deps: ChatRoutesDeps,
): Promise<void> {
  const vertexClientFactory = deps.vertexClientFactory ?? createVertexClient;

  app.post('/api/chat/stream', async (request, reply) => {
    const session = await loadSession(deps.sessionFilePath);
    if (!session?.refreshToken) {
      return reply.status(401).send({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Please sign in with Google before sending prompts.',
        },
      });
    }

    const projectId = session.selectedProjectId;
    const location = session.selectedLocation || 'us-central1';
    if (!projectId) {
      return reply.status(400).send({
        error: {
          code: 'NO_PROJECT_SELECTED',
          message: 'Please select a GCP project and Vertex AI region first.',
        },
      });
    }

    const parsed = chatStreamSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'INVALID_REQUEST',
          message: parsed.error.issues[0]?.message ?? 'Invalid chat payload.',
        },
      });
    }

    const { model, prompt, messages, systemInstruction } = parsed.data;
    const contents = messages
      ? messages.map((m) => ({
          role: m.role,
          parts: [{ text: m.text }],
        }))
      : prompt!;

    const abortController = new AbortController();
    const onDisconnect = () => {
      if (!reply.raw.writableEnded) {
        abortController.abort();
      }
    };

    reply.hijack();
    const existingHeaders: Record<string, string | string[] | number> = {};
    for (const [k, v] of Object.entries(reply.getHeaders())) {
      if (v !== undefined) {
        existingHeaders[k] = v as string | string[] | number;
      }
    }

    reply.raw.writeHead(200, {
      ...existingHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    reply.raw.on('close', onDisconnect);

    let latestUsage: UsageSummary | null = null;

    try {
      const authClient = deps.authManager.createAuthorizedClient(session);
      const ai = vertexClientFactory({
        authClient,
        projectId,
        location,
      });

      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config: {
          abortSignal: abortController.signal,
          ...(systemInstruction ? { systemInstruction } : {}),
        },
      });

      for await (const chunk of stream) {
        if (abortController.signal.aborted || reply.raw.writableEnded) {
          break;
        }

        if (chunk.usageMetadata) {
          latestUsage = {
            promptTokenCount: chunk.usageMetadata.promptTokenCount ?? 0,
            candidatesTokenCount: chunk.usageMetadata.candidatesTokenCount ?? 0,
            totalTokenCount: chunk.usageMetadata.totalTokenCount ?? 0,
          };
        }

        const text = chunk.text;
        if (typeof text === 'string' && text.length > 0) {
          reply.raw.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
      }

      if (!abortController.signal.aborted && !reply.raw.writableEnded) {
        reply.raw.write(
          `data: ${JSON.stringify({
            done: true,
            usage: latestUsage,
            projectId,
            location,
            model,
          })}\n\n`,
        );
      }
    } catch (err) {
      if (!abortController.signal.aborted && !reply.raw.writableEnded) {
        const mapped = mapVertexError(err, projectId);
        reply.raw.write(`data: ${JSON.stringify({ error: mapped })}\n\n`);
      }
    } finally {
      reply.raw.off('close', onDisconnect);
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    }
  });
}
