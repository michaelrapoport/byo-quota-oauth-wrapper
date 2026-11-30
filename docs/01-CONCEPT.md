# Concept Document: BYO-Quota OAuth Wrapper

## 1. Problem Statement

When teams or open-source maintainers build local AI tools (chat UIs, document analyzers, research assistants) powered by Google Vertex AI:
1. **Shared Keys Don't Scale:** Embedding a central API key or Service Account exposes one billing account to all users and violates least-privilege governance.
2. **`gcloud` CLI Friction:** Requiring designers, researchers, analysts, or external contributors to install `gcloud`, run `gcloud auth application-default login`, and configure `gcloud auth application-default set-quota-project` is error-prone.

## 2. Core Concept

`byo-quota-oauth-wrapper` bundles a local `127.0.0.1` Backend-for-Frontend (BFF) and browser UI with a standard Google Cloud **OAuth 2.0 Installed/Desktop App** flow:
1. **One-Click Sign-In:** The user clicks **"Sign in with Google"** in the local UI. The local BFF initiates OAuth 2.0 Authorization Code + PKCE (`S256`) using the app's registered GCP OAuth Client.
2. **Automatic Project & Quota Selection:** After consent, the BFF queries the official **Cloud Resource Manager API** (`projects.search` / `projects.list`) with the user's access token to list GCP projects the user actually has access to.
3. **Strict Per-User Billing & IAM Attribution:** The user picks their target GCP Project and Vertex AI region (e.g., `us-central1`). Every Vertex AI request made by the BFF uses **that user's OAuth token** and sets the `x-goog-user-project` header (and target project path), ensuring:
   - Vertex AI IAM (`roles/aiplatform.user`) is enforced per user by Google Cloud.
   - API quota and billing are charged strictly to the user's selected GCP project.
   - Audit logs in Cloud Logging record the real user principal.

## 3. Useful Circumstances ("When to Use")

| Circumstance | Why BYO-Quota OAuth Wrapper Helps |
|---|---|
| **Internal Team Tools** | Engineering builds one local app; analysts/PMs sign in with corporate Google SSO and bill their own department GCP project. |
| **Open-Source Local AI Apps** | Maintainers avoid paying for everyone's inference; users supply their own Google login + GCP project without touching `gcloud`. |
| **Zero-Setup Workshops / Hackathons** | Attendees clone or launch the app, click "Sign in", pick their sandbox project, and start prompting immediately. |

## 4. Security Boundaries & Non-Goals

- **OAuth Consent Screen & Client Ownership:** For public distribution, the publisher's GCP OAuth Consent Screen must follow Google's OAuth verification rules for sensitive/restricted scopes (`cloud-platform`). For internal Workspace organizations, configuring the OAuth Consent Screen as **Internal** restricts sign-in to organization members without external verification.
- **No Token Exposure to Browser JS:** OAuth `refresh_token` and `access_token` stay inside the local `127.0.0.1` BFF (never stored in browser `localStorage` or `sessionStorage`). The SPA talks only to `http://127.0.0.1:<port>/api/*` using a per-launch CSRF/session cookie or header.
- **No Quota Bypass:** Users must have `aiplatform.endpoints.predict` (e.g., `roles/aiplatform.user`) and billing enabled on their chosen GCP project; Google Cloud enforces this server-side.
- **Non-Goals:** Multi-user remote SaaS deployment (without adding proper server-side session storage, HTTPS, and web OAuth redirect URIs) or embedding central billing keys.
