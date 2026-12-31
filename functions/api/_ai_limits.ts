import { type Env, logError } from './_helpers'
import { countUse, requestNetwork } from './_network_limits'

/** AI calls from one network in an hour. A game makes about 20. */
export const HOURLY_PER_NETWORK = 120
/** AI calls from everybody in a day (UTC). In December 2026 the busiest day had about 70. */
export const DAILY_FOR_EVERYONE = 1000

const HOUR = 3600
const DAY = 86_400

function refuse(error: string, code: string, status: number, retryAfter?: number): Response {
  const headers: Record<string, string> = retryAfter ? { 'Retry-After': String(retryAfter) } : {}
  return Response.json({ error, code, retryAfter }, { status, headers })
}

/**
 * Counts one AI call by a visitor. Returns the refusal, or null when the call may go ahead.
 *
 * Without a working limiter nothing goes ahead: every call costs money, and the game plays on
 * without the AI's texts.
 */
export async function refuseAiCall({
  request,
  env,
  waitUntil,
}: Pick<EventContext<Env, string, unknown>, 'request' | 'env' | 'waitUntil'>): Promise<Response | null> {
  if (!env.AI_LIMITER) {
    return refuse('AI is unavailable', 'NO_LIMITER', 503)
  }

  try {
    // By network and not by cookie, because a visitor can drop the cookie. The network comes first,
    // so that somebody over their own limit doesn't use up everybody's.
    const network = requestNetwork(request)
    const own = await countUse(env.AI_LIMITER, `network:${network}`, HOURLY_PER_NETWORK, HOUR)
    if (!own.allowed) {
      return refuse('Too many AI requests. Try again later.', 'LIMIT_REACHED', 429, own.retryAfter)
    }

    const everyone = await countUse(env.AI_LIMITER, 'everyone', DAILY_FOR_EVERYONE, DAY)
    if (!everyone.allowed) {
      return refuse('The AI is resting until tomorrow.', 'LIMIT_REACHED', 429, everyone.retryAfter)
    }
    return null
  } catch (error) {
    waitUntil(logError(env, 'ai-limits', 'error', 'The AI limiter did not answer', error))
    return refuse('AI is unavailable', 'NO_LIMITER', 503)
  }
}
