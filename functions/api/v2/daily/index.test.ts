import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  getOrCreateUserIdMock,
  getRequestIdMock,
  logErrorMock,
  pickDailyCharacterMock,
  getDailyCompletionMock,
} = vi.hoisted(() => ({
  getOrCreateUserIdMock: vi.fn(),
  getRequestIdMock: vi.fn(() => 'req-daily-1'),
  logErrorMock: vi.fn().mockResolvedValue(undefined),
  pickDailyCharacterMock: vi.fn(),
  getDailyCompletionMock: vi.fn(),
}))

vi.mock('../../_helpers', () => ({
  errorResponse: (message: string, status: number) =>
    new Response(JSON.stringify({ error: message }), { status, headers: { 'Content-Type': 'application/json' } }),
  getOrCreateUserId: getOrCreateUserIdMock,
  getRequestId: getRequestIdMock,
  internalErrorResponse: (requestId: string) =>
    new Response(JSON.stringify({ error: 'Internal server error', requestId }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    }),
  jsonResponse: (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }),
  withRequestId: (response: Response, requestId: string) => {
    const next = new Response(response.body, response)
    next.headers.set('X-Request-Id', requestId)
    return next
  },
  withSetCookie: (response: Response, setCookieHeader?: string) => {
    if (!setCookieHeader) return response
    const next = new Response(response.body, response)
    next.headers.append('Set-Cookie', setCookieHeader)
    return next
  },
  logError: logErrorMock,
}))

vi.mock('./_shared', () => ({
  getUtcDateKey: () => '2026-05-02',
  pickDailyCharacter: pickDailyCharacterMock,
  getDailyCompletion: getDailyCompletionMock,
}))

import { onRequestGet } from './index'

function makeContext() {
  return {
    env: {
      GUESS_DB: {},
      COOKIE_SECRET: 'secret',
    },
    request: new Request('https://example.com/api/v2/daily'),
    waitUntil: vi.fn(),
  } as unknown as Parameters<typeof onRequestGet>[0]
}

describe('GET /api/v2/daily', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getOrCreateUserIdMock.mockResolvedValue({ userId: 'user-12345678', setCookieHeader: undefined })
    pickDailyCharacterMock.mockResolvedValue({ id: 'mario', name: 'Mario', image_url: null })
    getDailyCompletionMock.mockResolvedValue(null)
  })

  it('returns daily status with completion=false when no prior result', async () => {
    const res = await onRequestGet(makeContext())
    const body = await res.json() as {
      date: string
      characterId: string
      completed: boolean
      featuredCharacter: { id: string; name: string; imageUrl: string | null }
    }

    expect(res.status).toBe(200)
    expect(body.date).toBe('2026-05-02')
    expect(body.characterId).toBe('mario')
    expect(body.featuredCharacter).toEqual({ id: 'mario', name: 'Mario', imageUrl: null })
    expect(body.completed).toBe(false)
  })
})
