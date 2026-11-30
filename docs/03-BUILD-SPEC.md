# LLM Build Specification: BYO-Quota OAuth Wrapper

## 1. Tech Stack

- **Backend (Local BFF):** Node.js >= 20 LTS, TypeScript, `fastify` (or `express`), `google-auth-library`, `@google/genai`, `zod`
- **Frontend (SPA):** React, Vite, TypeScript, Tailwind CSS (or clean CSS)
- **Testing:** `vitest` (backend + frontend), `@testing-library/react`

> Verify exact TypeScript types for `google-auth-library` (`OAuth2Client`) and `@google/genai` (`GoogleGenAI` Vertex options and `x-goog-user-project` header injection via `httpOptions.headers` or `authClient.quotaProjectId`) before implementing `vertexClient.ts`.

## 2. Phased Implementation Plan

### Phase 1: BFF Core & Local Security Middleware
1. Scaffold `server/` with strict TypeScript config.
2. Implement `server/src/config.ts`:
   - Load OAuth Desktop Client config (`BYO_OAUTH_CLIENT_ID`, `BYO_OAUTH_CLIENT_SECRET`, or `oauth-client.json`).
   - Support `google-cloud` scopes: `https://www.googleapis.com/auth/cloud-platform` (plus optional `openid email` for displaying signed-in user email in UI).
3. Implement local security middleware in `server/src/index.ts`:
   - Bind strictly to `127.0.0.1`.
   - Validate `Host` header against `127.0.0.1:<port>` / `localhost:<port>`.
   - Enforce `SameSite=Strict` cookie + `X-Local-CSRF` header check on `/api/*`.

### Phase 2: OAuth 2.0 + PKCE & Token Store
1. Implement `server/src/auth/tokenStore.ts`:
   - Atomic `0600` file persistence in user config dir (`~/.config/byo-quota-wrapper/session.json` or OS appdata), storing `{ refreshToken, userEmail, selectedProjectId, selectedLocation }`.
   - Never expose `refreshToken` or `accessToken` in any HTTP response to the React SPA.
2. Implement `server/src/auth/pkceFlow.ts`:
   - Generate PKCE `code_verifier`/`code_challenge` (`S256`) and `state`.
   - Start ephemeral `127.0.0.1:0` OAuth callback server (or handle callback route on dedicated loopback port), exchange code for tokens, call Google userinfo / decode `id_token` email for display, persist `refreshToken`.
3. Implement `server/src/routes/authRoutes.ts`:
   - `POST /api/auth/start` -> returns `{ authUrl }` (and opens browser or lets UI open it).
   - `GET /api/auth/status` -> returns `{ authenticated, userEmail, selectedProjectId, selectedLocation }`.
   - `POST /api/auth/logout` -> revokes token at `oauth2.googleapis.com/revoke` and deletes local session file.

### Phase 3: GCP Project Discovery & Vertex AI Streaming
1. Implement `server/src/gcp/projects.ts`:
   - Query `https://cloudresourcemanager.googleapis.com/v3/projects:search?query=state:ACTIVE` using the user's `OAuth2Client` access token.
   - Return simplified `{ projectId, displayName, projectNumber }[]`.
2. Implement `server/src/gcp/vertexClient.ts`:
   - Construct `@google/genai` client with `vertexai: true`, `project: selectedProjectId`, `location: selectedLocation`, and `googleAuthOptions: { authClient }` (ensuring `x-goog-user-project: selectedProjectId` is applied so quota/billing maps to the user's selected project).
   - Map GCP `403`/`429` errors into structured UI-friendly error payloads (including the Vertex API enablement link when `SERVICE_DISABLED` occurs).
3. Implement `server/src/routes/chatRoutes.ts`:
   - `POST /api/chat/stream` -> streams Server-Sent Events (`data: {"text": "..."}\n\n`, `data: {"done": true, "usage": ...}\n\n`) and handles client disconnect (`AbortController`) cleanly.

### Phase 4: React Frontend SPA
1. Build `AuthGate.tsx`: clean sign-in button, loading/polling state while user completes consent in browser, sign-out button showing current email.
2. Build `ProjectPicker.tsx`: searchable dropdown of accessible GCP projects + Vertex AI region selector (`us-central1`, `us-east4`, `europe-west1`, `global`, etc.) + manual project ID fallback input (for users whose IAM grants Vertex access on a project without `resourcemanager.projects.get` list permission).
3. Build `ChatWorkspace.tsx`: model selector (`gemini-2.5-flash`, `gemini-2.5-pro`), streaming message view, token usage badge, and actionable error banner for IAM/billing/API-disabled responses.

### Phase 5: Automated Testing
1. `tests/server/pkceFlow.test.ts`: Test `Host` header rejection (DNS rebinding guard), `state` mismatch rejection, and mocked token exchange.
2. `tests/server/projects.test.ts`: Mock Cloud Resource Manager API response and verify active project filtering + error handling.
3. `tests/server/chatRoutes.test.ts`: Mock `@google/genai` stream and verify SSE framing, `AbortController` cleanup, and zero token leakage in API payloads.
4. `tests/web/ProjectPicker.test.tsx`: Verify project selection, manual project ID fallback, and API-disabled error banner rendering.

## 3. Acceptance Criteria

- [ ] Backend and frontend type-check and build cleanly (`tsc --noEmit`, `vite build`).
- [ ] All unit/component tests pass (`vitest run`).
- [ ] Browser SPA never receives `access_token`, `refresh_token`, or `client_secret` in any response or storage.
- [ ] All Vertex AI requests carry the signed-in user's OAuth token and target the user's selected GCP project (`x-goog-user-project`).

## 4. Guardrails for the Implementing LLM

- **Do NOT** return OAuth tokens or `client_secret` to the frontend browser SPA.
- **Do NOT** bind the local BFF to `0.0.0.0` or disable `Host`/CSRF checks.
- **Do NOT** assume `projects:search` always returns every project a user can bill—always include a manual `projectId` input fallback in `ProjectPicker.tsx`.
- **Do NOT** hardcode real OAuth client secrets in repository files; load from environment variables or a gitignored `oauth-client.json`.
