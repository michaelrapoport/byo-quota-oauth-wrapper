# Security Policy

## Reporting a Vulnerability

Please report security issues privately rather than opening a public issue:

- **Email:** [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com)
- **GitHub:** [Private Security Advisories](https://github.com/michaelrapoport/byo-quota-oauth-wrapper/security/advisories)

## Security Architecture

- **Zero Browser Token Exposure:** OAuth `refresh_token` and `access_token` remain inside the local `127.0.0.1` Fastify BFF (`0600` session file) and are never sent to browser `localStorage`, `sessionStorage`, or API responses.
- **DNS Rebinding & CSRF Protection:** Enforces strict `Host` allowlisting (`127.0.0.1:<port>` / `localhost:<port>`), loopback-only CORS, `HttpOnly; SameSite=Strict` launch cookies, and `X-Local-CSRF` verification on `/api/*`.
- **Per-User Quota & IAM Attribution:** Every Vertex AI call uses the signed-in user's OAuth token with `x-goog-user-project` set to their selected GCP project.
