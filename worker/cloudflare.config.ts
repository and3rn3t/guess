import { bindings, defineConfig, exports } from 'cf/config'

/**
 * How Cloudflare runs the game: the built app, and the API in ../functions. Read by `cf`,
 * Cloudflare's command line tool (`pnpm cf <command>`). `--mode` picks the environment:
 *
 *   development   local only (`pnpm cf:dev`), with empty storage on this computer
 *   preview       guess-site-preview, at guess-preview.andernet.dev, never on production data
 *   production    guess-site, at andernator.com and guess.andernet.dev. The default for `cf deploy`.
 *
 * Do NOT put secrets here. They are set on each Worker, and a deploy keeps them (ARCHITECTURE.md).
 */

const GATEWAYS = 'https://gateway.ai.cloudflare.com/v1/362c458c58efc6b65b7005148383403d'

/** Cron automation defaults (Mission Control backend workflows), the same everywhere. */
const AUTOMATION = {
  AUTO_CAPTURE_DQ_SNAPSHOT: bindings.text('true'),
  AUTO_DUPLICATES_BACKFILL: bindings.text('true'),
  AUTO_DUPLICATES_LIMIT: bindings.text('40'),
  AUTO_ENRICH_ONE: bindings.text('true'),
  AUTO_RETIRE_ENABLED: bindings.text('false'),
  AUTO_RETIRE_LIMIT: bindings.text('3'),
  AUTO_RETIRE_MIN_SCORE: bindings.text('0.9'),
  AUTO_RETIRE_MIN_SHOWN: bindings.text('20'),
  AUTO_RETIRE_WINDOW_DAYS: bindings.text('30'),
}

const PRODUCTION = {
  // Cloudflare AI Gateway: proxies OpenAI calls with caching, rate limiting, logging and cost analytics
  CLOUDFLARE_AI_GATEWAY: bindings.text(`${GATEWAYS}/andernet-ai/openai/chat/completions`),
  GUESS_DB: bindings.d1({ name: 'guess-db', id: '1ec6e6bd-56be-4ab6-9d90-09a15243154f' }),
  // I.2: LLM cost telemetry, queried with SQL in the Cloudflare dashboard
  LLM_COSTS: bindings.analyticsEngineDataset({ name: 'llm_costs' }),
  // I.4: one row per request, written by functions/_middleware.ts
  WORKER_TAIL: bindings.analyticsEngineDataset({ name: 'worker_tail' }),
}

// Experiments never touch production data, cost dashboards or rate limits
const PREVIEW = {
  CLOUDFLARE_AI_GATEWAY: bindings.text(`${GATEWAYS}/andernet-ai-preview/openai/chat/completions`),
  GUESS_DB: bindings.d1({ name: 'guess-db-preview', id: 'a02a0492-36d2-4513-8270-82a3467914de' }),
  LLM_COSTS: bindings.analyticsEngineDataset({ name: 'llm_costs_preview' }),
  WORKER_TAIL: bindings.analyticsEngineDataset({ name: 'worker_tail_preview' }),
}

export default defineConfig(({ mode, isPreview }) => {
  const production = mode === 'production'
  const name = production ? 'guess-site' : 'guess-site-preview'
  return {
    worker: {
      name,
      compatibilityDate: '2026-04-01',
      entrypoint: './index.ts',
      // A deploy points these at the Worker, taking them over from whatever held them before.
      // A pull request's own copy (`cf previews deploy`) has none of them.
      ...(isPreview
        ? {}
        : {
            domains: production
              ? ['andernator.com', 'guess.andernet.dev']
              : ['guess-preview.andernet.dev'],
          }),
      workersDev: false,
      // Each pull request's copy gets an address of its own
      previewUrls: !production,
      observability: { enabled: true },
      placement: { mode: 'smart' },
      assets: {
        // An address that doesn't exist opens the game
        notFoundHandling: 'single-page-application',
        // functions/_middleware.ts asks for the admin password and measures every request, so the
        // Worker sees them all, as Pages did
        runWorkerFirst: true,
      },
      exports: { RateLimiter: exports.durableObject({ storage: 'sqlite' }) },
      env: {
        ASSETS: bindings.assets(),
        GUESS_IMAGES: bindings.r2({ name: 'guess-images' }),
        // B.4: Workers AI for question embeddings (@cf/baai/bge-base-en-v1.5). It only runs at
        // Cloudflare, so locally it is left out: `pnpm cf:dev` then needs no login and costs nothing.
        ...(mode === 'development' ? {} : { AI: bindings.ai() }),
        ...AUTOMATION,
        // Counts visitors' AI calls (functions/api/_ai_limits.ts) and reveals, which stop without it. A pull
        // request's own copy has no OpenAI key, and would count in the preview site's object.
        ...(isPreview
          ? {}
          : { AI_LIMITER: bindings.durableObject({ worker: name, exportName: 'RateLimiter' }) }),
        ...(production ? PRODUCTION : PREVIEW),
        // A deploy stops while one of these is missing on the Worker, so the game can't lose them.
        // A pull request's own copy has none: its pages work, but it can't start a game.
        ...(isPreview ? {} : { COOKIE_SECRET: bindings.secret(), OPENAI_API_KEY: bindings.secret() }),
        ...(production ? { AI_GATEWAY_TOKEN: bindings.secret() } : {}),
        // Locally, only the names listed here are read from .dev.vars. On the real Workers they are
        // optional, and while ADMIN_CREDENTIAL is missing the admin pages stay closed.
        ...(mode === 'development'
          ? {
              AI_GATEWAY_TOKEN: bindings.secret(),
              ADMIN_CREDENTIAL: bindings.secret(),
              ERROR_LOG_VIA_TAIL: bindings.secret(),
            }
          : {}),
      },
    },
  }
})
