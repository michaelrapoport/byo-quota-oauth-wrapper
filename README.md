# BYO-Quota OAuth Wrapper (`byo-quota-oauth-wrapper`)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)

A local web workspace (Fastify `127.0.0.1` Backend-for-Frontend + React Vite SPA) that lets teams and open-source maintainers ship Gemini/Vertex AI tools where **every user signs in with their own Google account via OAuth 2.0 + PKCE and brings their own GCP Project for billing and quota (`x-goog-user-project`)**—eliminating shared API keys and removing any need for users to install or configure `gcloud` ADC.

## Features

- **Zero Browser Token Exposure:** OAuth 2.0 `refresh_token` and `access_token` remain strictly on the local `127.0.0.1` Fastify server (`0600` session file), never sent to browser JS.
- **DNS Rebinding & CSRF Hardening:** Enforces `Host` header validation (`127.0.0.1:<port>` / `localhost:<port>`), loopback-only CORS, `HttpOnly; SameSite=Strict` launch cookie, and `X-Local-CSRF` verification.
- **Automatic GCP Project Discovery:** Uses Cloud Resource Manager (`projects:search`) to list accessible active projects, plus a manual project ID fallback and region selector.
- **Per-User Vertex AI Streaming:** Instantiates `@google/genai` with `vertexai: true`, the user's `OAuth2Client`, and `x-goog-user-project`, streaming responses over SSE with actionable error banners for IAM/billing/API-disabled states.

## Installation & Quick Start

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

### Configure OAuth Client

Set `BYO_OAUTH_CLIENT_ID` / `BYO_OAUTH_CLIENT_SECRET` (see [.env.example](.env.example)), or place your downloaded Google Cloud Desktop OAuth JSON at `./oauth-client.json` (see [examples/oauth-client.example.json](examples/oauth-client.example.json)).

### Run in Development or Production

```bash
# Development (Fastify BFF on :3001 + Vite HMR on :5173)
npm run dev

# Production (builds web/dist and serves SPA + API from http://127.0.0.1:3001)
npm run build
npm start
```

## Documentation

- [Concept & Use Cases](docs/01-CONCEPT.md)
- [Software Architecture](docs/02-ARCHITECTURE.md)
- [Build Specification](docs/03-BUILD-SPEC.md)
- [Security Policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

## Support & Donations

If you find this project helpful and want to support ongoing open-source work:

- **Cash / Card (GitHub Sponsors):** [https://github.com/sponsors/michaelrapoport](https://github.com/sponsors/michaelrapoport)
- **Crypto:**
  - **Bitcoin (BTC):** `19ZDZWMcUYhwPaHSft7ghB1cuYctBA4VYS`
  - **Ethereum (ETH):** `0xEa467B363C4169eE5FcF2878afA2a97Bd75CB915`
  - **Solana (SOL):** `HwPfCHhCJPXCuTjYYBPqJFSX5TdsREhbCSkUjYdj1Vxq`
  - **Tezos (XTZ):** `tz1bWf2GpN49cxUujBs2rDd852bbDgjKbWWo`

## Author & License

- **Author:** **Michael Rapoport** — [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com) · [github.com/michaelrapoport](https://github.com/michaelrapoport)
- **License:** [MIT License](LICENSE) — Copyright (c) 2026 Michael Rapoport
