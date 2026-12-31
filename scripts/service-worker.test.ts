import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const SOURCE = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8')
const ORIGIN = 'https://andernator.com'

/** Runs public/sw.js with stand-ins for the browser's service worker features. */
function startServiceWorker({ olderWorker }: { olderWorker: boolean }) {
  const listeners = new Map<string, (event: unknown) => void>()
  const tab = { postMessage: vi.fn() }
  const cache = { addAll: vi.fn(async () => {}), match: vi.fn(async () => undefined), put: vi.fn(async () => {}) }
  const deleted: string[] = []

  runInNewContext(SOURCE, {
    URL,
    fetch: vi.fn(async () => new Response('ok')),
    caches: {
      open: async () => cache,
      match: async () => undefined,
      keys: async () => ['andernator-v1', 'andernator-fonts-v1'],
      delete: async (name: string) => deleted.push(name),
    },
    self: {
      location: { origin: ORIGIN },
      registration: { active: olderWorker ? {} : null },
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn(), matchAll: async () => [tab] },
      addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    },
  })

  /** Sends one event and waits for the work it hands to waitUntil. */
  const send = async (type: string) => {
    let work: unknown
    listeners.get(type)?.({ waitUntil: (promise: unknown) => { work = promise } })
    await work
  }

  /** True when the worker answers the request itself, false when it leaves it to the browser. */
  const answers = (url: string, init: { method?: string; mode?: string } = {}) => {
    const respondWith = vi.fn()
    listeners.get('fetch')?.({ request: { url, method: 'GET', mode: 'no-cors', ...init }, respondWith })
    return respondWith.mock.calls.length > 0
  }

  return { tab, deleted, send, answers }
}

describe('public/sw.js', () => {
  it.each([
    ['the human check', 'https://challenges.cloudflare.com/turnstile/v0/api.js'],
    ["the human check's own address", `${ORIGIN}/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1`],
    ['a font', 'https://fonts.gstatic.com/s/spacegrotesk/v22/font.woff2'],
    ['a font stylesheet', 'https://fonts.googleapis.com/css2?family=Space+Grotesk'],
  ])('leaves %s to the browser', (_name, url) => {
    expect(startServiceWorker({ olderWorker: false }).answers(url)).toBe(false)
  })

  it("still answers for the app's own pages, files and cached API calls", () => {
    const { answers } = startServiceWorker({ olderWorker: false })
    expect(answers(`${ORIGIN}/`, { mode: 'navigate' })).toBe(true)
    expect(answers(`${ORIGIN}/assets/index.js`)).toBe(true)
    expect(answers(`${ORIGIN}/api/v2/stats`)).toBe(true)
    expect(answers(`${ORIGIN}/api/v2/history`)).toBe(false)
    expect(answers(`${ORIGIN}/api/v2/stats`, { method: 'POST' })).toBe(false)
  })

  it('says nothing about an update on a first visit', async () => {
    const { tab, send } = startServiceWorker({ olderWorker: false })
    await send('install')
    await send('activate')
    expect(tab.postMessage).not.toHaveBeenCalled()
  })

  it('announces an update once when it replaces an older worker, and drops the old font cache', async () => {
    const { tab, deleted, send } = startServiceWorker({ olderWorker: true })
    await send('install')
    await send('activate')
    expect(tab.postMessage).toHaveBeenCalledTimes(1)
    expect(tab.postMessage).toHaveBeenCalledWith({ type: 'SW_UPDATED' })
    expect(deleted).toEqual(['andernator-fonts-v1'])
  })
})
