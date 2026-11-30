# Software Architecture: BYO-Quota OAuth Wrapper

## 1. System Context

```mermaid
flowchart TB
    subgraph LocalMachine["User Workstation (127.0.0.1)"]
        SPA["React SPA (Local Browser UI)"] -->|"HTTP + SSE + CSRF Header"| BFF["Local BFF Server (Node/Express or Fastify)"]
        BFF --> TokenStore["Local Encrypted / 0600 Token Store"]
        BFF --> GenAI["@google/genai (Vertex AI + OAuth2Client)"]
    end

    BFF -->|"OAuth2 + PKCE"| GoogleOAuth["Google OAuth 2.0 Endpoints"]
    BFF -->|"List accessible projects"| CRM["Cloud Resource Manager API"]
    GenAI -->|"Bearer User Token + x-goog-user-project"| Vertex["Vertex AI API"]
```

## 2. Onboarding & Inference Sequence

```mermaid
sequenceDiagram
    participant U as End User
    participant UI as React SPA
    participant B as Local BFF (127.0.0.1)
    participant G as Google OAuth2
    participant CRM as Cloud Resource Manager
    participant V as Vertex AI

    U->>UI: Click "Sign in with Google"
    UI->>B: POST /api/auth/start
    B->>B: Generate PKCE + state, bind loopback callback
    B-->>UI: { authUrl }
    UI->>G: Open authUrl in browser
    G-->>B: Callback ?code=...&state=...
    B->>G: Exchange code + code_verifier -> tokens
    B->>B: Store refresh_token in 0600 store (never sent to SPA)
    UI->>B: GET /api/projects
    B->>CRM: GET cloudresourcemanager.googleapis.com/v3/projects:search
    CRM-->>B: Accessible ACTIVE projects[]
    B-->>UI: [{ projectId, displayName }]
    U->>UI: Select projectId + region ("us-central1")
    UI->>B: POST /api/config/project { projectId, region }
    U->>UI: Send prompt
    UI->>B: POST /api/chat/stream (SSE)
    B->>V: generateContentStream (user OAuth2Client + x-goog-user-project)
    V-->>B: Token stream
    B-->>UI: SSE stream chunks
```

## 3. Target Repository Layout

```text
byo-quota-oauth-wrapper/
├── package.json                 # Workspace root (or concurrently scripts for server + web)
├── README.md
├── docs/
│   ├── 01-CONCEPT.md
│   ├── 02-ARCHITECTURE.md
│   └── 03-BUILD-SPEC.md
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts             # BFF entry point (strictly 127.0.0.1, generates launch nonce)
│       ├── config.ts            # OAuth Client ID/Secret config (env / oauth-client.json)
│       ├── auth/
│       │   ├── pkceFlow.ts      # Loopback OAuth2 + PKCE handler
│       │   └── tokenStore.ts    # Atomic 0600 token storage + logout/revoke
│       ├── gcp/
│       │   ├── projects.ts      # Cloud Resource Manager project discovery + AI Platform API check
│       │   └── vertexClient.ts  # Instantiates @google/genai with user OAuth2Client + quota project
│       └── routes/
│           ├── authRoutes.ts    # /api/auth/start, /status, /logout
│           ├── projectRoutes.ts # /api/projects, /api/config/project
│           └── chatRoutes.ts    # /api/chat/stream (SSE)
├── web/
│   ├── package.json
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx
│       ├── components/
│       │   ├── AuthGate.tsx     # Sign-in screen + OAuth status polling
│       │   ├── ProjectPicker.tsx# Searchable GCP project & region selector + API readiness badge
│       │   └── ChatWorkspace.tsx# Streaming prompt UI + quota/error banner
│       └── api/
│           └── client.ts        # Fetch + SSE wrapper injecting local CSRF/session header
└── tests/
    ├── server/
    │   ├── pkceFlow.test.ts
    │   ├── projects.test.ts
    │   └── chatRoutes.test.ts
    └── web/
        └── ProjectPicker.test.tsx
```

## 4. API & Security Design

### 4.1 BFF Local Session Protection (DNS Rebinding & CSRF Defense)
Because the BFF runs on `127.0.0.1`, any malicious website open in another browser tab could attempt cross-origin requests to `127.0.0.1:<port>` unless blocked. Enforce ALL three defenses:
1. **Strict `Host` header check:** Reject any request whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>`.
2. **Strict CORS policy:** Allow only the exact local UI origin (e.g., `http://127.0.0.1:5173` in dev, or same-origin in production build).
3. **Per-Boot Launch Nonce / HttpOnly SameSite=Strict Cookie:** On startup, the server serves the UI with an `HttpOnly; SameSite=Strict` session cookie (or requires `X-Local-Session` header in dev), rejecting state-changing or inference calls without it.

### 4.2 Vertex AI Readiness Check
When a user selects a GCP project, optionally verify readiness before the first prompt (or handle gracefully on error):
- Clear error mapping for common BYO-Quota issues:
  - `403 PERMISSION_DENIED` -> Missing `roles/aiplatform.user` on selected project.
  - `403 SERVICE_DISABLED` -> `aiplatform.googleapis.com` API not enabled on selected project (surface direct GCP Console enablement URL `https://console.developers.google.com/apis/api/aiplatform.googleapis.com/overview?project=<projectId>`).
  - `429 RESOURCE_EXHAUSTED` -> User's project hit Vertex AI quota.
