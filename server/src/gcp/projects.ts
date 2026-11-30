import type { OAuth2Client } from 'google-auth-library';

export interface GcpProjectSummary {
  projectId: string;
  displayName: string;
  projectNumber: string;
}

export interface VertexApiReadiness {
  status: 'enabled' | 'disabled' | 'unknown';
  enableUrl: string;
  message?: string;
}

export class ProjectDiscoveryError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = 'ProjectDiscoveryError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface RawResourceManagerProject {
  name?: string;
  projectId?: string;
  displayName?: string;
  state?: string;
}

interface RawSearchProjectsResponse {
  projects?: RawResourceManagerProject[];
  nextPageToken?: string;
}

export function buildVertexEnableUrl(projectId: string): string {
  return `https://console.developers.google.com/apis/api/aiplatform.googleapis.com/overview?project=${encodeURIComponent(projectId)}`;
}

function extractProjectNumber(resourceName?: string): string {
  if (!resourceName) {
    return '';
  }
  const prefix = 'projects/';
  return resourceName.startsWith(prefix) ? resourceName.slice(prefix.length) : resourceName;
}

async function getBearerToken(oauthClient: OAuth2Client): Promise<string> {
  const res = await oauthClient.getAccessToken();
  const token = typeof res === 'string' ? res : res?.token;
  if (!token) {
    throw new ProjectDiscoveryError(
      'Unable to obtain a Google OAuth access token. Please sign in again.',
      401,
      'UNAUTHENTICATED',
    );
  }
  return token;
}

export async function listAccessibleProjects(
  oauthClient: OAuth2Client,
  fetchFn: typeof fetch = fetch,
): Promise<GcpProjectSummary[]> {
  const token = await getBearerToken(oauthClient);
  const collected: GcpProjectSummary[] = [];
  let pageToken: string | undefined;
  let pagesFetched = 0;
  const maxPages = 5;

  do {
    const url = new URL('https://cloudresourcemanager.googleapis.com/v3/projects:search');
    url.searchParams.set('query', 'state:ACTIVE');
    url.searchParams.set('pageSize', '100');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const response = await fetchFn(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      let detail = `Cloud Resource Manager returned HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { error?: { message?: string; status?: string } };
        if (body.error?.message) {
          detail = body.error.message;
        }
      } catch {
        // Ignore JSON parse error on non-JSON upstream error body.
      }

      if (response.status === 401) {
        throw new ProjectDiscoveryError(
          'Your Google OAuth session expired or was revoked. Please sign in again.',
          401,
          'UNAUTHENTICATED',
        );
      }
      if (response.status === 403) {
        throw new ProjectDiscoveryError(
          `Project listing permission denied (${detail}). You can still enter your GCP Project ID manually below.`,
          403,
          'PERMISSION_DENIED',
        );
      }
      throw new ProjectDiscoveryError(detail, response.status, 'CRM_ERROR');
    }

    const payload = (await response.json()) as RawSearchProjectsResponse;
    for (const proj of payload.projects ?? []) {
      if (proj.state !== 'ACTIVE' || !proj.projectId) {
        continue;
      }
      collected.push({
        projectId: proj.projectId,
        displayName: proj.displayName?.trim() || proj.projectId,
        projectNumber: extractProjectNumber(proj.name),
      });
    }

    pageToken = payload.nextPageToken;
    pagesFetched += 1;
  } while (pageToken && pagesFetched < maxPages);

  collected.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return collected;
}

export async function checkVertexApiReadiness(
  oauthClient: OAuth2Client,
  projectId: string,
  fetchFn: typeof fetch = fetch,
): Promise<VertexApiReadiness> {
  const enableUrl = buildVertexEnableUrl(projectId);
  try {
    const token = await getBearerToken(oauthClient);
    const url = `https://serviceusage.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/services/aiplatform.googleapis.com`;
    const response = await fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-goog-user-project': projectId,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      return {
        status: 'unknown',
        enableUrl,
        message: 'Could not verify Vertex AI API enablement automatically (Service Usage check restricted).',
      };
    }

    const data = (await response.json()) as { state?: string };
    if (data.state === 'ENABLED') {
      return {
        status: 'enabled',
        enableUrl,
      };
    }
    return {
      status: 'disabled',
      enableUrl,
      message: `Vertex AI API (aiplatform.googleapis.com) is ${data.state ?? 'DISABLED'} on project "${projectId}".`,
    };
  } catch {
    return {
      status: 'unknown',
      enableUrl,
      message: 'Could not reach Service Usage API to pre-check Vertex AI readiness.',
    };
  }
}
