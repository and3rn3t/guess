const CACHE_NAME = 'andernator-v1'
const API_CACHE = 'andernator-api-v1'

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
]

// Read-only API endpoints eligible for stale-while-revalidate
const CACHEABLE_API = [
  '/api/characters', '/api/questions', '/api/stats', '/api/sync',
  '/api/v2/characters', '/api/v2/questions', '/api/v2/stats',
]

// True when this worker replaces an older one. On a first visit there is nothing to update.
let replacesOlderWorker = false

self.addEventListener('install', (event) => {
  replacesOlderWorker = Boolean(self.registration.active)
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  const validCaches = new Set([CACHE_NAME, API_CACHE])
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => !validCaches.has(k)).map((k) => caches.delete(k))
      )
    ).then(() => {
      if (!replacesOlderWorker) return
      // Notify all open tabs that a new SW has taken over
      return self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: 'SW_UPDATED' }))
      })
    })
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)

  // Skip non-GET requests
  if (request.method !== 'GET') return

  // Leave other sites' files (fonts, Cloudflare's human check) and Cloudflare's own addresses to
  // the browser. A fetch made in here follows this file's Content-Security-Policy, whose
  // connect-src doesn't list those sites, so it would fail where the page's own request works.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/cdn-cgi/')) return

  // Cacheable API endpoints: stale-while-revalidate
  if (CACHEABLE_API.some((path) => url.pathname === path)) {
    event.respondWith(
      caches.open(API_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const fetchPromise = fetch(request)
            .then((response) => {
              if (response.ok) cache.put(request, response.clone())
              return response
            })
            .catch(() => cached)
          return cached || fetchPromise
        })
      )
    )
    return
  }

  // Skip other API/LLM requests
  if (url.pathname.startsWith('/api/')) return

  // Navigation requests: network-first with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone))
          }
          return response
        })
        .catch(() => caches.match('/index.html'))
    )
    return
  }

  // Static assets: stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone))
          }
          return response
        })
        .catch(() => cached)

      return cached || fetchPromise
    })
  )
})
