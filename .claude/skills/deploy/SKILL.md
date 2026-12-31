---
name: deploy
description: Deploy the app to Cloudflare Workers or troubleshoot deployment issues.
argument-hint: Optional deployment target or issue to troubleshoot
disable-model-invocation: true
---

# Deploy to Cloudflare

Deploy the Guess game to Cloudflare Workers.

## Prerequisites
- Authenticated with Cloudflare: `pnpm cf:login` (runs `cf auth login`)
- Project builds cleanly: `pnpm build`

## Deployment Commands
- **Production**: `pnpm deploy` — builds and deploys to production
- **Preview**: `pnpm deploy:preview` — builds and deploys to a preview URL
- **Local with CF bindings**: `pnpm cf:dev` — builds the app, then runs the Worker locally on port 8788 with a local database

## Configuration
- `worker/cloudflare.config.ts` — the Workers `guess-site` (production) and `guess-site-preview` (preview): addresses, bindings and settings
- Build command: `tsc -b --noCheck && vite build`
- Output directory: `dist/`
- See [ARCHITECTURE.md](../../../ARCHITECTURE.md) for CI/CD pipeline details and infrastructure bindings

## Important Considerations
- Persistence uses localStorage (`useKV` hook) for client-side data and Cloudflare D1/KV for server-side
- Server game sessions stored in Cloudflare KV (`game:{sessionId}`, 1hr TTL)
- Character data served from D1; images from R2
- See [ARCHITECTURE.md — Data Layer](../../../ARCHITECTURE.md#data-layer) for full details

## Troubleshooting
- "Not logged in" → Run `pnpm cf:login`
- Build fails → Check `pnpm build` works locally first
- 404 on routes → This is a SPA; `notFoundHandling` in `worker/cloudflare.config.ts` opens the app for them. For the API, `worker/router.ts` turns file names in `functions/` into addresses
- KV/D1 errors → Verify the bindings in `worker/cloudflare.config.ts`
- "Missing secret" → The first deploy of a Worker needs `--secrets-file` (see ARCHITECTURE.md, Deployment)

Carry out the deployment or troubleshooting described in the user's request.
