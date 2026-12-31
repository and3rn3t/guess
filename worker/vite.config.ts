import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

/**
 * How `cf` packs the Worker. This folder is its own package so that `cf` uses this file and not
 * ../vite.config.ts, which builds the React app.
 */
export default defineConfig({
  plugins: [cloudflare()],
  // The app is already built (`pnpm build`): its files are copied as they are
  publicDir: '../dist',
  // .dev.vars stays in the repository's root
  envDir: '..',
  // `pnpm cf:dev`. The mobile app looks for the API at this port.
  preview: { host: '0.0.0.0', port: 8788, strictPort: true },
  resolve: {
    alias: {
      '@guess/app-core': new URL('../packages/app-core/src/index.ts', import.meta.url).pathname,
      '@guess/game-engine': new URL('../packages/game-engine/src/index.ts', import.meta.url).pathname,
    },
  },
})
