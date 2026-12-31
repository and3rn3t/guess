export interface Verdict {
  allowed: boolean
  retryAfter: number
}

/**
 * The part of an address that stands for one household. IPv6 hands every home at least a /64, so
 * one visitor has countless addresses, and only the first four groups say who it is.
 */
export function networkOf(ip: string): string {
  if (!ip.includes(':')) return ip
  const start = ip.split('::')[0].split(':').filter(Boolean)
  return [...start, '0', '0', '0', '0'].slice(0, 4).join(':').toLowerCase()
}

/** The network a request comes from. A visitor can drop the cookie, but not this. */
export function requestNetwork(request: Request): string {
  return networkOf(request.headers.get('CF-Connecting-IP') ?? 'unknown')
}

/** Counts one use of `name`, and says whether it is within `max` for each `window` seconds. */
export async function countUse(
  limiter: DurableObjectNamespace,
  name: string,
  max: number,
  window: number,
): Promise<Verdict> {
  const stub = limiter.get(limiter.idFromName(name))
  const response = await stub.fetch(`https://rate-limiter.internal/?max=${max}&window=${window}`, { method: 'POST' })
  return response.json<Verdict>()
}
