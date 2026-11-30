import type {
  ApiErrorPayload,
  AuthStatus,
  GcpProject,
  SelectProjectResult,
  UsageSummary,
  VertexApiReadiness,
} from '../types';

export class BffApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly remediation?: string;
  public readonly actionUrl?: string;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'BffApiError';
    this.status = status;
    this.code = payload.code;
    this.remediation = payload.remediation;
    this.actionUrl = payload.actionUrl;
  }
}

let cachedCsrfToken: string | null = null;
let bootstrapPromise: Promise<string> | null = null;

export function resetClientSession(): void {
  cachedCsrfToken = null;
  bootstrapPromise = null;
}

export async function ensureCsrfToken(forceRefresh = false): Promise<string> {
  if (cachedCsrfToken && !forceRefresh) {
    return cachedCsrfToken;
  }
  if (bootstrapPromise && !forceRefresh) {
    return bootstrapPromise;
  }

  bootstrapPromise = (async () => {
    const res = await fetch('/api/bootstrap', {
      method: 'GET',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      throw new BffApiError(res.status, {
        code: 'BOOTSTRAP_FAILED',
        message: 'Failed to initialize local BFF session.',
      });
    }
    const data = (await res.json()) as { csrfToken: string };
    cachedCsrfToken = data.csrfToken;
    return cachedCsrfToken;
  })();

  try {
    return await bootstrapPromise;
  } finally {
    bootstrapPromise = null;
  }
}

async function apiFetch(
  path: string,
  init: RequestInit = {},
  retryOnCsrf = true,
): Promise<Response> {
  const csrfToken = await ensureCsrfToken();
  const headers = new Headers(init.headers);
  headers.set('X-Local-CSRF', csrfToken);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  if (response.status === 403 && retryOnCsrf) {
    try {
      const cloned = response.clone();
      const body = (await cloned.json()) as { error?: ApiErrorPayload };
      if (body.error?.code === 'CSRF_VALIDATION_FAILED') {
        await ensureCsrfToken(true);
        return apiFetch(path, init, false);
      }
    } catch {
      // Ignore parse failures and fall through.
    }
  }

  return response;
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: ApiErrorPayload };
  if (!response.ok) {
    throw new BffApiError(
      response.status,
      data.error ?? {
        code: 'HTTP_ERROR',
        message: `Request failed with status ${response.status}`,
      },
    );
  }
  return data;
}

export async function getAuthStatus(): Promise<AuthStatus> {
  const res = await apiFetch('/api/auth/status', { method: 'GET' });
  return parseJsonOrThrow<AuthStatus>(res);
}

export async function startAuth(): Promise<{ authUrl: string }> {
  const res = await apiFetch('/api/auth/start', { method: 'POST' });
  return parseJsonOrThrow<{ authUrl: string }>(res);
}

export async function logout(): Promise<void> {
  const res = await apiFetch('/api/auth/logout', { method: 'POST' });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function listProjects(): Promise<GcpProject[]> {
  const res = await apiFetch('/api/projects', { method: 'GET' });
  const data = await parseJsonOrThrow<{ projects: GcpProject[] }>(res);
  return data.projects;
}

export async function selectProjectConfig(
  projectId: string,
  location: string,
): Promise<SelectProjectResult> {
  const res = await apiFetch('/api/config/project', {
    method: 'POST',
    body: JSON.stringify({ projectId, location }),
  });
  return parseJsonOrThrow<SelectProjectResult>(res);
}

export async function checkProjectReadiness(
  projectId: string,
): Promise<VertexApiReadiness & { projectId: string }> {
  const res = await apiFetch(
    `/api/projects/${encodeURIComponent(projectId)}/readiness`,
    { method: 'GET' },
  );
  return parseJsonOrThrow<VertexApiReadiness & { projectId: string }>(res);
}

export interface StreamChatParams {
  model: string;
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  systemInstruction?: string;
  signal: AbortSignal;
  onText: (chunk: string) => void;
  onDone: (meta: { usage: UsageSummary | null }) => void;
  onError: (err: ApiErrorPayload) => void;
}

export async function streamChat(params: StreamChatParams): Promise<void> {
  const res = await apiFetch('/api/chat/stream', {
    method: 'POST',
    signal: params.signal,
    body: JSON.stringify({
      model: params.model,
      messages: params.messages,
      ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
    }),
  });

  if (!res.ok) {
    await parseJsonOrThrow(res);
    return;
  }

  if (!res.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  const processEventBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    for (const line of lines) {
      if (!line.startsWith('data:')) {
        continue;
      }
      const rawJson = line.slice(5).trim();
      if (!rawJson) {
        continue;
      }
      const event = JSON.parse(rawJson) as {
        text?: string;
        done?: boolean;
        usage?: UsageSummary | null;
        error?: ApiErrorPayload;
      };

      if (typeof event.text === 'string') {
        params.onText(event.text);
      } else if (event.error) {
        finished = true;
        params.onError(event.error);
      } else if (event.done) {
        finished = true;
        params.onDone({ usage: event.usage ?? null });
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      if (part.trim()) {
        processEventBlock(part);
      }
    }
  }

  if (buffer.trim()) {
    processEventBlock(buffer);
  }

  if (!finished && !params.signal.aborted) {
    params.onDone({ usage: null });
  }
}
