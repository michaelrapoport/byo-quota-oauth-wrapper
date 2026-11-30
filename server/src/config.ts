import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'openid',
  'email',
] as const;

export const ALLOWED_LOCATIONS = [
  'us-central1',
  'us-east1',
  'us-east4',
  'us-west1',
  'europe-west1',
  'europe-west4',
  'asia-northeast1',
  'global',
] as const;

export interface OAuthClientConfig {
  clientId: string;
  clientSecret?: string;
}

export interface ServerConfig {
  host: '127.0.0.1';
  port: number;
  webOrigin: string;
  sessionFilePath: string;
  oauth: OAuthClientConfig | null;
}

interface RawOAuthClientFile {
  installed?: {
    client_id?: string;
    client_secret?: string;
  };
  web?: {
    client_id?: string;
    client_secret?: string;
  };
  client_id?: string;
  client_secret?: string;
}

export function getDefaultConfigDir(): string {
  const overrideDir = process.env.BYO_DATA_DIR?.trim();
  if (overrideDir) {
    return overrideDir;
  }
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'byo-quota-wrapper');
  }
  const xdgConfigHome = process.env.XDG_CONFIG_HOME?.trim();
  const baseDir = xdgConfigHome || path.join(os.homedir(), '.config');
  return path.join(baseDir, 'byo-quota-wrapper');
}

export function getDefaultSessionPath(): string {
  return path.join(getDefaultConfigDir(), 'session.json');
}

export function loadOAuthClientConfig(cwd = process.cwd()): OAuthClientConfig | null {
  const envClientId = process.env.BYO_OAUTH_CLIENT_ID?.trim();
  const envClientSecret = process.env.BYO_OAUTH_CLIENT_SECRET?.trim();

  if (envClientId) {
    return {
      clientId: envClientId,
      ...(envClientSecret ? { clientSecret: envClientSecret } : {}),
    };
  }

  const candidates = [
    process.env.BYO_OAUTH_CONFIG_PATH?.trim(),
    path.resolve(cwd, 'oauth-client.json'),
    path.resolve(cwd, '..', 'oauth-client.json'),
  ].filter((p): p is string => Boolean(p));

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) {
      continue;
    }
    const rawText = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(rawText) as RawOAuthClientFile;
    const block = parsed.installed ?? parsed.web ?? parsed;
    const clientId = block.client_id?.trim();
    const clientSecret = block.client_secret?.trim();
    if (clientId) {
      return {
        clientId,
        ...(clientSecret ? { clientSecret } : {}),
      };
    }
  }

  return null;
}

export function loadServerConfig(): ServerConfig {
  const portRaw = Number.parseInt(process.env.PORT ?? '3001', 10);
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 3001;
  const webOrigin = process.env.BYO_WEB_ORIGIN?.trim() || 'http://127.0.0.1:5173';

  return {
    host: '127.0.0.1',
    port,
    webOrigin,
    sessionFilePath: getDefaultSessionPath(),
    oauth: loadOAuthClientConfig(),
  };
}
