import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

/** How `cf` packs this Worker. This folder is its own package, apart from the app's Vite set-up. */
export default defineConfig({ plugins: [cloudflare()] })
