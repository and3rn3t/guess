/// <reference types="@cloudflare/workers-types" />
/// <reference types="vite/client" />
import { onRequest as middleware } from '../functions/_middleware'
import { createRouter, type Context, type FunctionModule, type Handler } from './router'

// cloudflare.config.ts declares it under this name
export { RateLimiter } from '../functions/_rate-limiter-do'

interface Env {
  /** The built app's files. */
  ASSETS: Fetcher
}

// Every file that answers an address. Names that start with _ are helpers, and functions/cron has
// scheduled work that nothing starts (see ARCHITECTURE.md).
const findRoute = createRouter(
  import.meta.glob<FunctionModule>(
    [
      '../functions/**/*.ts',
      '!../functions/**/_*',
      '!../functions/**/*.test.ts',
      '!../functions/**/__tests__/**',
      '!../functions/cron/**',
    ],
    { eager: true }
  )
)

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url)
    const route = findRoute(request.method, pathname)
    const context: Context = {
      request: request as unknown as Request,
      env,
      params: route?.params ?? {},
      data: {},
      functionPath: pathname,
      waitUntil: (promise) => ctx.waitUntil(promise),
      passThroughOnException: () => ctx.passThroughOnException(),
      next: async () => {
        const response = route
          ? await route.handler(context)
          : ((await env.ASSETS.fetch(request)) as unknown as Response)
        // A copy, because headers on a response from elsewhere can't be changed
        return new Response(response.body, response)
      },
    }
    return (middleware as unknown as Handler)(context)
  },
} satisfies ExportedHandler<Env>
