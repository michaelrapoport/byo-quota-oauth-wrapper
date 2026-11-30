import { GoogleGenAI, type GoogleGenAIOptions } from '@google/genai';
import type { OAuth2Client } from 'google-auth-library';
import { buildVertexEnableUrl } from './projects.js';

export interface CreateVertexClientParams {
  authClient: OAuth2Client;
  projectId: string;
  location: string;
}

export type VertexClientFactory = (params: CreateVertexClientParams) => GoogleGenAI;

export type VertexErrorCode =
  | 'SERVICE_DISABLED'
  | 'BILLING_DISABLED'
  | 'PERMISSION_DENIED'
  | 'RESOURCE_EXHAUSTED'
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'ABORTED'
  | 'INTERNAL_ERROR';

export interface MappedVertexError {
  status: number;
  code: VertexErrorCode;
  message: string;
  remediation: string;
  actionUrl?: string;
}

export function createVertexClient({
  authClient,
  projectId,
  location,
}: CreateVertexClientParams): GoogleGenAI {
  authClient.quotaProjectId = projectId;

  return new GoogleGenAI({
    vertexai: true,
    project: projectId,
    location,
    googleAuthOptions: {
      // google-auth-library v11's AnyAuthClient utility type narrows out OAuth2Client,
      // though OAuth2Client extends AuthClient and GoogleAuth accepts it directly at runtime.
      authClient:
        authClient as unknown as NonNullable<GoogleGenAIOptions['googleAuthOptions']>['authClient'],
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    },
    httpOptions: {
      headers: {
        'x-goog-user-project': projectId,
      },
    },
  });
}

function extractStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const obj = err as Record<string, unknown>;
  if (typeof obj.status === 'number') {
    return obj.status;
  }
  if (typeof obj.code === 'number') {
    return obj.code;
  }
  if (obj.response && typeof obj.response === 'object') {
    const resp = obj.response as Record<string, unknown>;
    if (typeof resp.status === 'number') {
      return resp.status;
    }
  }
  return undefined;
}

export function mapVertexError(err: unknown, projectId: string): MappedVertexError {
  if (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted'))
  ) {
    return {
      status: 499,
      code: 'ABORTED',
      message: 'Generation was cancelled.',
      remediation: 'Send a new message whenever you are ready.',
    };
  }

  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown Vertex AI error');
  const upper = rawMessage.toUpperCase();
  const status = extractStatus(err);
  const enableUrl = buildVertexEnableUrl(projectId);

  if (
    upper.includes('SERVICE_DISABLED') ||
    upper.includes('API HAS NOT BEEN USED') ||
    upper.includes('AIPLATFORM.GOOGLEAPIS.COM') && upper.includes('DISABLED')
  ) {
    return {
      status: 403,
      code: 'SERVICE_DISABLED',
      message: `Vertex AI API is not enabled on project "${projectId}".`,
      remediation:
        'Enable the Vertex AI API (aiplatform.googleapis.com) in Google Cloud Console for this project, wait a minute, and retry.',
      actionUrl: enableUrl,
    };
  }

  if (
    upper.includes('BILLING_DISABLED') ||
    upper.includes('BILLING ACCOUNT') ||
    upper.includes('BILLING NOT ENABLED')
  ) {
    return {
      status: 403,
      code: 'BILLING_DISABLED',
      message: `Billing is not enabled on project "${projectId}".`,
      remediation:
        'Link an active Google Cloud billing account to this project or select another billed project.',
      actionUrl: `https://console.cloud.google.com/billing/linkedaccount?project=${encodeURIComponent(projectId)}`,
    };
  }

  if (status === 401 || upper.includes('UNAUTHENTICATED') || upper.includes('INVALID_GRANT')) {
    return {
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Your Google OAuth session has expired or been revoked.',
      remediation: 'Sign out and sign back in with Google to refresh your credentials.',
    };
  }

  if (status === 403 || upper.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message: `Permission denied on project "${projectId}".`,
      remediation:
        'Ensure your Google account has the Vertex AI User role (roles/aiplatform.user) or aiplatform.endpoints.predict permission on this project.',
      actionUrl: `https://console.cloud.google.com/iam-admin/iam?project=${encodeURIComponent(projectId)}`,
    };
  }

  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) {
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      message: `Quota or rate limit exceeded on project "${projectId}".`,
      remediation:
        'Wait briefly and retry, switch to a different Vertex AI region, or request a quota increase in Cloud Console.',
      actionUrl: `https://console.cloud.google.com/iam-admin/quotas?project=${encodeURIComponent(projectId)}`,
    };
  }

  if (status === 404 || upper.includes('NOT_FOUND')) {
    return {
      status: 404,
      code: 'NOT_FOUND',
      message: `Requested Vertex AI model or location was not found on project "${projectId}".`,
      remediation:
        'Verify that the selected model is available in your chosen Vertex AI region (for example, us-central1 or global).',
    };
  }

  return {
    status: status && status >= 400 && status < 600 ? status : 500,
    code: 'INTERNAL_ERROR',
    message: rawMessage || 'Vertex AI request failed.',
    remediation: 'Check your selected GCP project, region, and model, then try again.',
  };
}
