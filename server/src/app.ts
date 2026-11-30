import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { PkceAuthManager, safeEqual, type OAuth2ClientFactory } from './auth/pkceFlow.js';
import type { ServerConfig } from './config.js';
import type { VertexClientFactory } from './gcp/vertexClient.js';
import { registerAuthRoutes } from './routes/authRoutes.js';
import { registerChatRoutes } from './routes/chatRoutes.js';
import { registerProjectRoutes } from './routes/projectRoutes.js';

export const LOCAL_SESSION_COOKIE = 'byo_local_session';
export const LOCAL_CSRF_HEADER = 'x-local-csrf';

export interface BuildAppOptions {
  config: ServerConfig;
  authManager?: PkceAuthManager;
  createOAuthClient?: OAuth2ClientFactory;
  vertexClientFactory?: VertexClientFactory;
  fetchFn?: typeof fetch;
  launchCookieValue?: string;
  csrfToken?: string;
  staticDistDir?: string | null;
  logger?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  authManager: PkceAuthManager;
  launchCookieValue: string;
  csrfToken: string;
  setBoundPort: (port: number) => void;
}

function isAllowedHostHeader(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) {
    return false;
  }
  const normalized = hostHeader.trim().toLowerCase();
  const allowed = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (port === 80) {
    allowed.add('127.0.0.1');
    allowed.add('localhost');
  }
  return allowed.has(normalized);
}

function buildAllowedOrigins(webOrigin: string, port: number): Set<string> {
  const origins = new Set<string>([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ]);

  try {
    const url = new URL(webOrigin);
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
      origins.add(url.origin);
      const altHost = url.hostname === '127.0.0.1' ? 'localhost' : '127.0.0.1';
      origins.add(`${url.protocol}//${altHost}${url.port ? `:${url.port}` : ''}`);
    }
  } catch {
    // Ignore malformed BYO_WEB_ORIGIN and fall back to server origin only.
  }

  return origins;
}

export async function buildApp(options: BuildAppOptions): Promise<BuiltApp> {
  const { config } = options;
  let activePort = config.port;

  const launchCookieValue =
    options.launchCookieValue ?? crypto.randomBytes(32).toString('hex');
  const csrfToken = options.csrfToken ?? crypto.randomBytes(32).toString('hex');

  const app = Fastify({
    logger: options.logger ?? false,
  });

  // 1. Strict Host header check (DNS rebinding defense)
  app.addHook('onRequest', async (request, reply) => {
    if (!isAllowedHostHeader(request.headers.host, activePort)) {
      return reply.status(403).send({
        error: {
          code: 'FORBIDDEN_HOST',
          message: 'Host header is not an allowed loopback address.',
        },
      });
    }
  });

  // 2. Strict CORS policy (loopback UI origins only)
  await app.register(cors, {
    credentials: true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Local-CSRF'],
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const allowedOrigins = buildAllowedOrigins(config.webOrigin, activePort);
      callback(null, allowedOrigins.has(origin));
    },
  });

  // 3. HttpOnly SameSite=Strict cookie support
  await app.register(cookie);

  // 4. Local CSRF + session cookie validation on /api/*
  app.addHook('preHandler', async (request, reply) => {
    if (request.method === 'OPTIONS') {
      return;
    }

    const pathname = request.url.split('?')[0] ?? request.url;
    if (!pathname.startsWith('/api/')) {
      return;
    }

    if (pathname === '/api/health' || pathname === '/api/bootstrap') {
      return;
    }

    const sessionCookie = request.cookies?.[LOCAL_SESSION_COOKIE];
    const headerRaw = request.headers[LOCAL_CSRF_HEADER];
    const headerToken = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;

    if (
      !sessionCookie ||
      !headerToken ||
      !safeEqual(sessionCookie, launchCookieValue) ||
      !safeEqual(headerToken, csrfToken)
    ) {
      return reply.status(403).send({
        error: {
          code: 'CSRF_VALIDATION_FAILED',
          message: 'Missing or invalid local session cookie or X-Local-CSRF header.',
        },
      });
    }
  });

  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/bootstrap', async (request, reply) => {
    const secFetchSite = request.headers['sec-fetch-site'];
    if (secFetchSite === 'cross-site') {
      return reply.status(403).send({
        error: {
          code: 'CROSS_SITE_BLOCKED',
          message: 'Cross-site bootstrap requests are forbidden.',
        },
      });
    }

    reply.setCookie(LOCAL_SESSION_COOKIE, launchCookieValue, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
    });

    return reply.send({ csrfToken });
  });

  const authManager =
    options.authManager ??
    new PkceAuthManager({
      oauthConfig: config.oauth,
      sessionFilePath: config.sessionFilePath,
      createOAuthClient: options.createOAuthClient,
      fetchFn: options.fetchFn,
    });

  await registerAuthRoutes(app, {
    authManager,
    sessionFilePath: config.sessionFilePath,
  });

  await registerProjectRoutes(app, {
    authManager,
    sessionFilePath: config.sessionFilePath,
    fetchFn: options.fetchFn,
  });

  await registerChatRoutes(app, {
    authManager,
    sessionFilePath: config.sessionFilePath,
    vertexClientFactory: options.vertexClientFactory,
  });

  // Optional production static SPA serving
  const appDir = path.dirname(fileURLToPath(import.meta.url));
  const defaultDistDir =
    [
      path.resolve(appDir, '..', '..', 'web', 'dist'),
      path.resolve(appDir, '..', '..', '..', 'web', 'dist'),
      path.resolve(process.cwd(), '..', 'web', 'dist'),
      path.resolve(process.cwd(), 'web', 'dist'),
    ].find((candidate) => fs.existsSync(candidate)) ?? null;
  const distDir =
    options.staticDistDir === null ? null : (options.staticDistDir ?? defaultDistDir);

  if (distDir && fs.existsSync(distDir)) {
    await app.register(fastifyStatic, {
      root: distDir,
      prefix: '/',
    });

    app.setNotFoundHandler((request, reply) => {
      const pathname = request.url.split('?')[0] ?? request.url;
      if (pathname.startsWith('/api/')) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: `Route ${request.method} ${pathname} not found.`,
          },
        });
      }
      reply.setCookie(LOCAL_SESSION_COOKIE, launchCookieValue, {
        httpOnly: true,
        sameSite: 'strict',
        path: '/',
      });
      return reply.sendFile('index.html');
    });
  }

  return {
    app,
    authManager,
    launchCookieValue,
    csrfToken,
    setBoundPort: (port: number) => {
      activePort = port;
    },
  };
}
