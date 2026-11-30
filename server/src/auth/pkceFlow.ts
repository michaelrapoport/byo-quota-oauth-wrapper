import crypto from 'node:crypto';
import http from 'node:http';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { OAUTH_SCOPES, type OAuthClientConfig } from '../config.js';
import {
  clearSession,
  loadSession,
  updateSession,
  type StoredSession,
} from './tokenStore.js';

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

export interface PendingAuthFlow {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  oauthClient: OAuth2Client;
  server: http.Server;
  timeoutId: NodeJS.Timeout;
}

export interface AuthFlowState {
  inProgress: boolean;
  lastError: string | null;
}

export type OAuth2ClientFactory = (opts: {
  clientId: string;
  clientSecret?: string;
  redirectUri?: string;
}) => OAuth2Client;

const defaultOAuth2ClientFactory: OAuth2ClientFactory = ({
  clientId,
  clientSecret,
  redirectUri,
}) =>
  new OAuth2Client({
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
    ...(redirectUri ? { redirectUri } : {}),
  });

export function generateCodeVerifier(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function generateCodeChallenge(codeVerifier: string): string {
  return crypto.createHash('sha256').update(codeVerifier).digest('base64url');
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = generateCodeVerifier();
  return {
    codeVerifier,
    codeChallenge: generateCodeChallenge(codeVerifier),
  };
}

export function generateState(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractEmailFromIdToken(idToken?: string | null): string | undefined {
  if (!idToken) {
    return undefined;
  }
  const parts = idToken.split('.');
  if (parts.length < 2 || !parts[1]) {
    return undefined;
  }
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      email?: unknown;
    };
    return typeof payload.email === 'string' && payload.email.length > 0
      ? payload.email
      : undefined;
  } catch {
    return undefined;
  }
}

async function fetchUserEmail(
  accessToken: string,
  fetchFn: typeof fetch,
): Promise<string | undefined> {
  try {
    const resp = await fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!resp.ok) {
      return undefined;
    }
    const data = (await resp.json()) as { email?: unknown };
    return typeof data.email === 'string' && data.email.length > 0 ? data.email : undefined;
  } catch {
    return undefined;
  }
}

function renderCallbackHtml(title: string, message: string, success: boolean): string {
  const accent = success ? '#15803d' : '#b91c1c';
  const safeTitle = title.replace(/[<>&"]/g, '');
  const safeMessage = message.replace(/[<>&"]/g, '');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    .card { background: #1e293b; border: 1px solid #334155; border-top: 4px solid ${accent}; border-radius: 12px; padding: 28px 32px; max-width: 440px; text-align: center; }
    h1 { font-size: 1.25rem; margin: 0 0 10px; }
    p { color: #cbd5e1; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
  </div>
</body>
</html>`;
}

export interface PkceAuthManagerOptions {
  oauthConfig: OAuthClientConfig | null;
  sessionFilePath: string;
  createOAuthClient?: OAuth2ClientFactory;
  fetchFn?: typeof fetch;
  flowTimeoutMs?: number;
}

export class PkceAuthManager {
  private oauthConfig: OAuthClientConfig | null;
  private readonly sessionFilePath: string;
  private readonly createOAuthClient: OAuth2ClientFactory;
  private readonly fetchFn: typeof fetch;
  private readonly flowTimeoutMs: number;
  private pending: PendingAuthFlow | null = null;
  private lastError: string | null = null;

  constructor(options: PkceAuthManagerOptions) {
    this.oauthConfig = options.oauthConfig;
    this.sessionFilePath = options.sessionFilePath;
    this.createOAuthClient = options.createOAuthClient ?? defaultOAuth2ClientFactory;
    this.fetchFn = options.fetchFn ?? fetch;
    this.flowTimeoutMs = options.flowTimeoutMs ?? 5 * 60 * 1000;
  }

  public isConfigured(): boolean {
    return Boolean(this.oauthConfig?.clientId);
  }

  public getFlowState(): AuthFlowState {
    return {
      inProgress: this.pending !== null,
      lastError: this.lastError,
    };
  }

  private takePending(): PendingAuthFlow | null {
    if (!this.pending) {
      return null;
    }
    const current = this.pending;
    this.pending = null;
    clearTimeout(current.timeoutId);
    return current;
  }

  private async closeLoopbackServer(server: http.Server): Promise<void> {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  public async cancelPending(): Promise<void> {
    const current = this.takePending();
    if (!current) {
      return;
    }
    await this.closeLoopbackServer(current.server);
  }

  public async startAuth(): Promise<{ authUrl: string; redirectUri: string; state: string }> {
    if (!this.oauthConfig?.clientId) {
      throw new Error(
        'OAuth client is not configured. Set BYO_OAUTH_CLIENT_ID (and optional BYO_OAUTH_CLIENT_SECRET) or place oauth-client.json in the project root.',
      );
    }

    await this.cancelPending();
    this.lastError = null;

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = generateState();

    const server = http.createServer((req, res) => {
      void this.handleLoopbackHttpRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to bind ephemeral loopback OAuth callback server.');
    }

    const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;
    const oauthClient = this.createOAuthClient({
      clientId: this.oauthConfig.clientId,
      clientSecret: this.oauthConfig.clientSecret,
      redirectUri,
    });

    const authUrl = oauthClient.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [...OAUTH_SCOPES],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });

    const timeoutId = setTimeout(() => {
      this.lastError = 'OAuth login timed out before completion.';
      void this.cancelPending();
    }, this.flowTimeoutMs);
    timeoutId.unref?.();

    this.pending = {
      state,
      codeVerifier,
      redirectUri,
      oauthClient,
      server,
      timeoutId,
    };

    return { authUrl, redirectUri, state };
  }

  public async handleCallbackParams(
    params: {
      code?: string | null;
      state?: string | null;
      error?: string | null;
      errorDescription?: string | null;
    },
    closeServerImmediately = true,
  ): Promise<{ ok: boolean; statusCode: number; title: string; message: string }> {
    const active = this.pending;
    if (!active) {
      return {
        ok: false,
        statusCode: 400,
        title: 'No Active Sign-In',
        message: 'No pending OAuth sign-in flow was found. Please restart sign-in from the app.',
      };
    }

    const finalize = async () => {
      const taken = this.takePending();
      if (closeServerImmediately && taken) {
        await this.closeLoopbackServer(taken.server);
      }
    };

    if (params.error) {
      this.lastError = params.errorDescription || `Google OAuth error: ${params.error}`;
      await finalize();
      return {
        ok: false,
        statusCode: 400,
        title: 'Sign-In Cancelled',
        message: this.lastError,
      };
    }

    if (!params.state || !safeEqual(params.state, active.state)) {
      this.lastError = 'OAuth state mismatch. Rejected callback to protect against CSRF.';
      await finalize();
      return {
        ok: false,
        statusCode: 400,
        title: 'State Validation Failed',
        message: 'Security state mismatch detected. Please close this tab and try signing in again.',
      };
    }

    if (!params.code) {
      this.lastError = 'Authorization code missing from OAuth callback.';
      await finalize();
      return {
        ok: false,
        statusCode: 400,
        title: 'Missing Authorization Code',
        message: this.lastError,
      };
    }

    try {
      const { tokens } = await active.oauthClient.getToken({
        code: params.code,
        codeVerifier: active.codeVerifier,
        redirect_uri: active.redirectUri,
      });

      const existing = await loadSession(this.sessionFilePath);
      const refreshToken = tokens.refresh_token ?? existing?.refreshToken;
      if (!refreshToken) {
        throw new Error(
          'Google did not return a refresh_token. Try revoking app access in your Google Account and signing in again.',
        );
      }

      let userEmail = extractEmailFromIdToken(tokens.id_token);
      if (!userEmail && tokens.access_token) {
        userEmail = await fetchUserEmail(tokens.access_token, this.fetchFn);
      }

      await updateSession(this.sessionFilePath, {
        refreshToken,
        ...(userEmail ? { userEmail } : {}),
      });

      this.lastError = null;
      await finalize();

      return {
        ok: true,
        statusCode: 200,
        title: 'Sign-In Complete',
        message: 'You are now signed in. You may close this browser tab and return to the application.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth token exchange failed.';
      this.lastError = msg;
      await finalize();
      return {
        ok: false,
        statusCode: 500,
        title: 'Token Exchange Failed',
        message: 'Could not complete Google sign-in. Return to the app and retry.',
      };
    }
  }

  private async handleLoopbackHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (reqUrl.pathname !== '/oauth2callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      res.end('Not found');
      return;
    }

    const activeServer = this.pending?.server;
    const result = await this.handleCallbackParams(
      {
        code: reqUrl.searchParams.get('code'),
        state: reqUrl.searchParams.get('state'),
        error: reqUrl.searchParams.get('error'),
        errorDescription: reqUrl.searchParams.get('error_description'),
      },
      false,
    );

    res.writeHead(result.statusCode, {
      'Content-Type': 'text/html; charset=utf-8',
      Connection: 'close',
    });
    await new Promise<void>((resolve) => {
      res.end(renderCallbackHtml(result.title, result.message, result.ok), () => resolve());
    });
    if (activeServer) {
      await this.closeLoopbackServer(activeServer);
    }
  }

  public createAuthorizedClient(session: StoredSession): OAuth2Client {
    if (!this.oauthConfig?.clientId) {
      throw new Error('OAuth client configuration is missing.');
    }
    if (!session.refreshToken) {
      throw new Error('User is not authenticated.');
    }
    const client = this.createOAuthClient({
      clientId: this.oauthConfig.clientId,
      clientSecret: this.oauthConfig.clientSecret,
    });
    client.setCredentials({
      refresh_token: session.refreshToken,
    });
    if (session.selectedProjectId) {
      client.quotaProjectId = session.selectedProjectId;
    }
    return client;
  }

  public async logout(): Promise<void> {
    await this.cancelPending();
    this.lastError = null;
    const session = await loadSession(this.sessionFilePath);
    if (session?.refreshToken) {
      try {
        await this.fetchFn('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ token: session.refreshToken }).toString(),
        });
      } catch {
        // Proceed with local session deletion even if remote revoke fails.
      }
    }
    await clearSession(this.sessionFilePath);
  }
}
