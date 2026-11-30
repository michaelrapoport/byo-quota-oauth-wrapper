![byo-quota-oauth-wrapper banner](assets/banner.png)

# byo-quota-oauth-wrapper

**Local `127.0.0.1` Fastify BFF and React workspace for per-user Google OAuth 2.0 sign-in and BYO-quota Vertex AI billing (`x-goog-user-project`).**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-ea4aaa.svg)](https://github.com/sponsors/michaelrapoport)

`byo-quota-oauth-wrapper` lets teams and open-source maintainers distribute a local Gemini / Vertex AI web workspace without handing out shared API keys or teaching teammates to install `gcloud`. Each user signs in with their own Google account via OAuth 2.0 PKCE, picks their own GCP project, and runs Vertex AI inference billed and IAM-governed strictly under their own account.

---

## What Makes It Different

- **Zero Tokens in the Browser:** OAuth 2.0 `refresh_token` and `access_token` values stay exclusively inside the local `127.0.0.1` Fastify BFF (`0600` session file) and are never sent to browser `localStorage`, `sessionStorage`, or SPA payloads.
- **Hardened Against Localhost Attacks:** Enforces strict `Host` header validation (`127.0.0.1:<port>` / `localhost:<port>`) to block DNS rebinding, loopback-only CORS, `HttpOnly; SameSite=Strict` launch cookies, and `X-Local-CSRF` header verification.
- **Per-User Quota & IAM Attribution:** Every `@google/genai` Vertex AI call authenticates with the signed-in user's `OAuth2Client` and sets `x-goog-user-project` to their chosen GCP project.

## Key Capabilities

- **One-Click OAuth 2.0 + PKCE (`S256`):** Browser sign-in via an ephemeral `127.0.0.1` callback listener using your app's Desktop/Installed OAuth client.
- **Automatic GCP Project Discovery:** Queries Cloud Resource Manager (`projects:search`) for active projects, paired with a manual `projectId` input fallback and Vertex AI region picker.
- **Actionable GCP Error Mapping:** Streams Server-Sent Events (`/api/chat/stream`) with abort support and translates `403 SERVICE_DISABLED`, missing `roles/aiplatform.user`, or `429` quota errors into clear UI guidance with direct API enablement links.

## Tech Stack

- **Backend (BFF):** Node.js `>=20`, TypeScript, `Fastify v5`, `@fastify/cookie`, `@fastify/cors`, `@fastify/static`, `zod`
- **Google & Auth SDKs:** `@google/genai`, `google-auth-library`, Cloud Resource Manager v3 REST API
- **Frontend (SPA):** `React 19`, `Vite 8`, TypeScript
- **Testing:** `vitest` (Fastify security/SSE route tests + `@testing-library/react` / `jsdom` UI tests)

## Quick Start

```bash
git clone https://github.com/michaelrapoport/byo-quota-oauth-wrapper.git
cd byo-quota-oauth-wrapper
npm install
npm --prefix server install
npm --prefix web install
npm run typecheck
npm run build
npm test
```

Configure your Google Cloud Desktop OAuth client via [.env.example](.env.example) (`BYO_OAUTH_CLIENT_ID` / `BYO_OAUTH_CLIENT_SECRET`) or `./oauth-client.json` (see [examples/oauth-client.example.json](examples/oauth-client.example.json)), then launch:

```bash
# Development mode (Fastify BFF on :3001 + Vite HMR on :5173)
npm run dev
```

## Runtime Modes

| Mode | Command | How It Runs |
|---|---|---|
| **Development (`dev`)** | `npm run dev` | Runs `tsx watch` Fastify BFF (`127.0.0.1:3001`) alongside Vite HMR (`127.0.0.1:5173`) |
| **Production (`start`)** | `npm run build && npm start` | Serves the built `web/dist` React bundle and `/api/*` from the single `127.0.0.1:3001` Fastify origin |

## Documentation

- [Concept & Use Cases](docs/01-CONCEPT.md)
- [Software Architecture](docs/02-ARCHITECTURE.md)
- [Build Specification](docs/03-BUILD-SPEC.md)
- [Security Policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

## Support

If this template helps your team adopt per-user Vertex AI safely, consider supporting its development:

- **GitHub Sponsors (Cash / Card):** [https://github.com/sponsors/michaelrapoport](https://github.com/sponsors/michaelrapoport)
- **Buy Me a Coffee:** [https://www.buymeacoffee.com/michaelrapoport](https://www.buymeacoffee.com/michaelrapoport)
- **Ko-fi:** [https://ko-fi.com/michaelrapoport](https://ko-fi.com/michaelrapoport)
- **Crypto:**
  - **Bitcoin (BTC):** `19ZDZWMcUYhwPaHSft7ghB1cuYctBA4VYS`
  - **Ethereum (ETH):** `0xEa467B363C4169eE5FcF2878afA2a97Bd75CB915`
  - **Solana (SOL):** `HwPfCHhCJPXCuTjYYBPqJFSX5TdsREhbCSkUjYdj1Vxq`
  - **Tezos (XTZ):** `tz1bWf2GpN49cxUujBs2rDd852bbDgjKbWWo`

## Author & License

- **Author:** **Michael Rapoport** — [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com) · [github.com/michaelrapoport](https://github.com/michaelrapoport)
- **License:** [MIT License](LICENSE)
