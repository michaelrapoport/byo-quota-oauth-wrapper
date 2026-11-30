import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface StoredSession {
  refreshToken?: string;
  userEmail?: string;
  selectedProjectId?: string;
  selectedLocation?: string;
  updatedAt?: string;
}

export interface PublicSessionStatus {
  authenticated: boolean;
  userEmail: string | null;
  selectedProjectId: string | null;
  selectedLocation: string | null;
}

export async function loadSession(filePath: string): Promise<StoredSession | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      refreshToken: typeof obj.refreshToken === 'string' ? obj.refreshToken : undefined,
      userEmail: typeof obj.userEmail === 'string' ? obj.userEmail : undefined,
      selectedProjectId:
        typeof obj.selectedProjectId === 'string' ? obj.selectedProjectId : undefined,
      selectedLocation:
        typeof obj.selectedLocation === 'string' ? obj.selectedLocation : undefined,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

export async function saveSession(filePath: string, session: StoredSession): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });

  const payload: StoredSession = {
    ...session,
    updatedAt: new Date().toISOString(),
  };

  const tempPath = `${filePath}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(payload, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });

  try {
    await fs.chmod(tempPath, 0o600);
  } catch {
    // Windows ACLs may ignore POSIX mode bits; ignore non-fatal chmod error.
  }

  await fs.rename(tempPath, filePath);

  try {
    await fs.chmod(filePath, 0o600);
  } catch {
    // Ignore on platforms without POSIX chmod support.
  }
}

export async function updateSession(
  filePath: string,
  patch: Partial<StoredSession>,
): Promise<StoredSession> {
  const existing = (await loadSession(filePath)) ?? {};
  const next: StoredSession = {
    ...existing,
    ...patch,
  };
  await saveSession(filePath, next);
  return next;
}

export async function clearSession(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
}

export function toPublicSessionStatus(session: StoredSession | null): PublicSessionStatus {
  const authenticated = Boolean(session?.refreshToken);
  return {
    authenticated,
    userEmail: authenticated ? (session?.userEmail ?? null) : null,
    selectedProjectId: authenticated ? (session?.selectedProjectId ?? null) : null,
    selectedLocation: authenticated ? (session?.selectedLocation ?? null) : null,
  };
}
