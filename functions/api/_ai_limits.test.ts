import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RateLimiter } from '../_rate-limiter-do'
import { DAILY_FOR_EVERYONE, HOURLY_PER_NETWORK, refuseAiCall as refuse } from './_ai_limits'
import { networkOf } from './_network_limits'
import type { Env } from './_helpers'

/** The real limiter, with its storage in memory. */
function makeEnv(): Env {
  const objects = new Map<string, RateLimiter>()
  const makeObject = (): RateLimiter => {
    const storage = new Map<string, unknown>()
    return new RateLimiter({
      storage: {
        get: async (key: string) => storage.get(key),
        put: async (key: string, value: unknown) => void storage.set(key, value),
      },
    } as unknown as DurableObjectState)
  }
  return {
    AI_LIMITER: {
      idFromName: (name: string) => name,
      get: (name: string) => {
        const object = objects.get(name) ?? makeObject()
        objects.set(name, object)
        return { fetch: (url: string, init: RequestInit) => object.fetch(new Request(url, init)) }
      },
    },
  } as unknown as Env
}

const refuseAiCall = (request: Request, env: Env): Promise<Response | null> =>
  refuse({ request, env, waitUntil: vi.fn() } as unknown as Parameters<typeof refuse>[0])

const from = (ip: string, headers: Record<string, string> = {}): Request =>
  new Request('https://example.com/api/llm', { headers: { 'CF-Connecting-IP': ip, ...headers } })

async function spend(env: Env, ip: string, times: number): Promise<void> {
  for (let i = 0; i < times; i++) expect(await refuseAiCall(from(ip), env)).toBeNull()
}

describe('refuseAiCall', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-31T10:15:00Z') })
    return () => vi.useRealTimers()
  })

  it('stops a network at its hourly limit, whatever cookie or user it claims', async () => {
    const env = makeEnv()
    await spend(env, '192.0.2.1', HOURLY_PER_NETWORK)

    const refusal = await refuseAiCall(from('192.0.2.1', { Cookie: '__gu_id=new', 'X-User-Id': 'new' }), env)
    expect(refusal?.status).toBe(429)
    expect(refusal?.headers.get('Retry-After')).toBe(String(45 * 60))
    expect(await refuseAiCall(from('192.0.2.2'), env)).toBeNull()

    vi.setSystemTime(new Date('2026-12-31T11:00:00Z'))
    expect(await refuseAiCall(from('192.0.2.1'), env)).toBeNull()
  })

  it('stops everybody at the daily limit, until the next day', async () => {
    const env = makeEnv()
    for (let i = 0; i < DAILY_FOR_EVERYONE; i++) await spend(env, `198.51.100.${i}`, 1)

    expect((await refuseAiCall(from('203.0.113.9'), env))?.status).toBe(429)

    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
    expect(await refuseAiCall(from('203.0.113.9'), env)).toBeNull()
  })

  it('does not take from everybody\'s limit once a network is over its own', async () => {
    const env = makeEnv()
    await spend(env, '192.0.2.1', HOURLY_PER_NETWORK)
    for (let i = 0; i < DAILY_FOR_EVERYONE; i++) await refuseAiCall(from('192.0.2.1'), env)

    expect(await refuseAiCall(from('192.0.2.2'), env)).toBeNull()
  })

  it('lets nothing through without a limiter, or when it fails', async () => {
    expect((await refuseAiCall(from('192.0.2.1'), {} as Env))?.status).toBe(503)

    const broken = { AI_LIMITER: { idFromName: () => { throw new Error('down') } } } as unknown as Env
    expect((await refuseAiCall(from('192.0.2.1'), broken))?.status).toBe(503)
  })
})

describe('networkOf', () => {
  it('keeps an IPv4 address, and the first half of an IPv6 address', () => {
    expect(networkOf('192.0.2.1')).toBe('192.0.2.1')
    expect(networkOf('2001:DB8:1:2:3:4:5:6')).toBe('2001:db8:1:2')
    expect(networkOf('2001:db8:1:2::9')).toBe('2001:db8:1:2')
    expect(networkOf('2001:db8::9')).toBe('2001:db8:0:0')
  })
})
