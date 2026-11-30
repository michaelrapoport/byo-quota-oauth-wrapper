export interface AuthStatus {
  authenticated: boolean;
  userEmail: string | null;
  selectedProjectId: string | null;
  selectedLocation: string | null;
  authInProgress: boolean;
  authError: string | null;
  oauthConfigured: boolean;
}

export interface GcpProject {
  projectId: string;
  displayName: string;
  projectNumber: string;
}

export interface VertexApiReadiness {
  status: 'enabled' | 'disabled' | 'unknown';
  enableUrl: string;
  message?: string;
}

export interface SelectProjectResult {
  ok: boolean;
  selectedProjectId: string;
  selectedLocation: string;
  readiness: VertexApiReadiness;
}

export interface UsageSummary {
  promptTokenCount: number;
  candidatesTokenCount: number;
  totalTokenCount: number;
}

export interface ApiErrorPayload {
  status?: number;
  code: string;
  message: string;
  remediation?: string;
  actionUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  usage?: UsageSummary | null;
}

export const VERTEX_LOCATIONS = [
  { id: 'us-central1', label: 'us-central1 (Iowa)' },
  { id: 'us-east4', label: 'us-east4 (Northern Virginia)' },
  { id: 'us-east1', label: 'us-east1 (South Carolina)' },
  { id: 'us-west1', label: 'us-west1 (Oregon)' },
  { id: 'europe-west1', label: 'europe-west1 (Belgium)' },
  { id: 'europe-west4', label: 'europe-west4 (Netherlands)' },
  { id: 'asia-northeast1', label: 'asia-northeast1 (Tokyo)' },
  { id: 'global', label: 'global' },
] as const;

export const GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
] as const;
