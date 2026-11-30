# Contributing to `byo-quota-oauth-wrapper`

Thank you for contributing to `byo-quota-oauth-wrapper`!

## Development Setup

```bash
npm install
npm --prefix server install
npm --prefix web install
npm run typecheck
npm run build
npm test
```

## Guidelines

1. Never expose OAuth `access_token`, `refresh_token`, or `client_secret` to the browser SPA.
2. Keep `server/` strictly bound to `127.0.0.1`, preserving `Host`-header validation, strict CORS, `SameSite=Strict` launch cookie, and `X-Local-CSRF` verification.
3. Keep `npm run typecheck`, `npm run build`, and `npm test` (both `server` and `web`) passing.

## Maintainer

- **Michael Rapoport** — [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com) · [GitHub](https://github.com/michaelrapoport)
