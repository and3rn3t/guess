import { bindings, defineConfig } from 'cf/config'

/**
 * I.4: Tail Worker for the game's Worker. It receives every request as a batch of trace events and
 * writes one Analytics Engine row per event (path, status, cpuMs, outcome, exception). Powers the
 * AN.29 latency budget panel and the AN.30 live ops strip.
 *
 * It isn't connected: functions/_middleware.ts writes the same rows. To connect it, add
 * `tailConsumers: [{ worker: 'guess-tail-production' }]` in worker/cloudflare.config.ts and stop
 * writing them there.
 *
 * Deploy: `pnpm deploy:tail` or `pnpm deploy:tail:preview`
 */
export default defineConfig(({ mode }) => {
  const production = mode === 'production'
  return {
    worker: {
      name: production ? 'guess-tail-production' : 'guess-tail-preview',
      compatibilityDate: '2026-04-01',
      entrypoint: './src/index.ts',
      observability: { enabled: true },
      env: {
        WORKER_TAIL: bindings.analyticsEngineDataset({
          name: production ? 'worker_tail' : 'worker_tail_preview',
        }),
        // PI.3.b: lets this Worker insert `error_logs` rows for the game's Worker, once
        // ERROR_LOG_VIA_TAIL=1 is set there. See "Error Pipeline" in ARCHITECTURE.md.
        GUESS_DB: production
          ? bindings.d1({ name: 'guess-db', id: '1ec6e6bd-56be-4ab6-9d90-09a15243154f' })
          : bindings.d1({ name: 'guess-db-preview', id: 'a02a0492-36d2-4513-8270-82a3467914de' }),
      },
    },
  }
})
