import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RateLimiter } from '../../../_rate-limiter-do'
import { buildEnv, createTestDb, invokeHandler, type TestDb } from '../../admin/__tests__/harness'
import { toNameQuery } from './_reveal_match'
import { HOURLY_REVEALS, onRequestPost } from './reveal'

interface Reply {
  found: boolean
  characterId: string | null
  attributesFilled: number
  discrepancies: number
  candidates: { id: string; category: string }[]
  error?: string
}

/** The real limiter, with its storage in memory. */
function makeLimiter(): unknown {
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
    idFromName: (name: string) => name,
    get: (name: string) => {
      const object = objects.get(name) ?? makeObject()
      objects.set(name, object)
      return { fetch: (url: string, init: RequestInit) => object.fetch(new Request(url, init)) }
    },
  }
}

const ANSWERS = [
  { questionId: 'isHuman', value: 'yes' },
  { questionId: 'canFly', value: 'no' },
  { questionId: 'isVillain', value: 'maybe' },
]

describe('POST /api/v2/game/reveal', () => {
  let db: TestDb
  let env: Record<string, unknown>

  const addCharacter = (id: string, name: string, category = 'comics', popularity = 0.5): void => {
    db.raw
      .prepare('INSERT INTO characters (id, name, category, popularity) VALUES (?, ?, ?, ?)')
      .run(id, name, category, popularity)
  }
  const reveal = (body: Record<string, unknown>, ip = '192.0.2.1') =>
    invokeHandler<Reply>(onRequestPost, {
      env,
      headers: { 'CF-Connecting-IP': ip },
      body: { answers: ANSWERS, ...body },
    })
  const reveals = (): unknown[] => db.raw.prepare('SELECT * FROM game_reveals').all()
  const learned = (id: string): Record<string, number> =>
    Object.fromEntries(
      (
        db.raw
          .prepare('SELECT attribute_key, value FROM character_attributes WHERE character_id = ?')
          .all(id) as { attribute_key: string; value: number }[]
      ).map((row) => [row.attribute_key, row.value]),
    )

  beforeEach(() => {
    db = createTestDb()
    env = {
      ...buildEnv({ db }),
      COOKIE_SECRET: 'test-secret',
      AI_LIMITER: makeLimiter(),
    }
    for (const key of ['isHuman', 'canFly', 'isVillain']) {
      db.raw.prepare('INSERT OR IGNORE INTO attribute_definitions (key, display_text) VALUES (?, ?)').run(key, key)
    }
  })
  afterEach(() => db.close())

  it('asks which one when only longer names match, and stores nothing', async () => {
    addCharacter('robin-hood', 'Robin Hood', 'books', 0.9)
    addCharacter('robin-buckley', 'Robin Buckley', 'tv-shows', 0.4)
    addCharacter('batman', 'Batman')

    const { body } = await reveal({ characterName: 'Robin' })
    expect(body.found).toBe(false)
    expect(body.candidates.map((c) => c.id)).toEqual(['robin-hood', 'robin-buckley'])
    expect(reveals()).toEqual([])
    expect(learned('robin-hood')).toEqual({})
  })

  it('asks which one when several characters have exactly this name', async () => {
    addCharacter('robin-tv', 'Robin', 'tv-shows')
    addCharacter('robin-film', 'Robin', 'movies')

    const { body } = await reveal({ characterName: 'robin' })
    expect(body.candidates).toHaveLength(2)
    expect(reveals()).toEqual([])
  })

  it('learns about the character that was picked, and no other', async () => {
    addCharacter('robin-tv', 'Robin', 'tv-shows')
    addCharacter('robin-film', 'Robin', 'movies')

    const { body } = await reveal({ characterName: 'Robin', characterId: 'robin-film' })
    expect(body).toMatchObject({ found: true, characterId: 'robin-film', attributesFilled: 2, candidates: [] })
    expect(learned('robin-film')).toEqual({ isHuman: 1, canFly: 0 })
    expect(learned('robin-tv')).toEqual({})
    expect(reveals()).toHaveLength(1)
  })

  it('refuses a pick that does not have the typed name', async () => {
    addCharacter('robin', 'Robin')
    addCharacter('batman', 'Batman')

    const { response } = await reveal({ characterName: 'Robin', characterId: 'batman' })
    expect(response.status).toBe(400)
    expect(learned('batman')).toEqual({})
  })

  it('takes one step for an exact name that only one character has', async () => {
    addCharacter('robin', 'Robin')
    addCharacter('robin-hood', 'Robin Hood')

    const { body } = await reveal({ characterName: 'robin' })
    expect(body).toMatchObject({ found: true, characterId: 'robin', attributesFilled: 2 })
  })

  it('keeps the name when nobody has it, or when it is none of the candidates', async () => {
    addCharacter('robin-hood', 'Robin Hood')

    expect((await reveal({ characterName: 'Zorblax' })).body).toMatchObject({ found: false, candidates: [] })
    expect((await reveal({ characterName: 'Robin', characterId: null })).body).toMatchObject({
      found: false,
      candidates: [],
    })
    expect(reveals()).toMatchObject([
      { actual_character_name: 'Zorblax', actual_character_id: null },
      { actual_character_name: 'Robin', actual_character_id: null },
    ])
    expect(learned('robin-hood')).toEqual({})
  })

  it.each(['%', '_', 'R%n', 'R_bin', '"', '*', 'Robin" OR "Batman', 'name:Robin', 'NEAR('])(
    'treats %s as plain text',
    async (characterName) => {
      addCharacter('robin', 'Robin')
      addCharacter('batman', 'Batman')

      const { response, body } = await reveal({ characterName })
      expect(response.status).toBe(200)
      expect(body).toMatchObject({ found: false, candidates: [] })
    },
  )

  it('leaves known values alone, counts what contradicts them and skips unknown attributes', async () => {
    addCharacter('robin', 'Robin')
    db.raw
      .prepare('INSERT INTO character_attributes (character_id, attribute_key, value) VALUES (?, ?, ?), (?, ?, ?)')
      .run('robin', 'isHuman', 0, 'robin', 'canFly', null)

    const answers = [...ANSWERS, { questionId: 'madeUp', value: 'yes' }]
    const { body } = await reveal({ characterName: 'Robin', answers })
    expect(body).toMatchObject({ attributesFilled: 1, discrepancies: 1 })
    expect(learned('robin')).toEqual({ isHuman: 0, canFly: 0 })
  })

  it('stops a network at its hourly limit, whatever cookie it sends', async () => {
    for (let i = 0; i < HOURLY_REVEALS; i++) {
      expect((await reveal({ characterName: 'Zorblax' })).response.status).toBe(200)
    }
    const { response } = await reveal({ characterName: 'Zorblax' })
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect((await reveal({ characterName: 'Zorblax' }, '192.0.2.2')).response.status).toBe(200)
  })

  it('stores nothing without a limiter', async () => {
    delete env.AI_LIMITER
    expect((await reveal({ characterName: 'Zorblax' })).response.status).toBe(503)
    expect(reveals()).toEqual([])
  })

  it('refuses answers it does not know', async () => {
    const answers = [{ questionId: 'isHuman', value: 'purple' }]
    expect((await reveal({ characterName: 'Robin', answers })).response.status).toBe(400)
    expect((await reveal({ characterName: '<b></b>' })).response.status).toBe(400)
  })

  it('says no details when something breaks', async () => {
    db.raw.exec('DROP TABLE game_reveals')
    const { response, body } = await reveal({ characterName: 'Zorblax' })
    expect(response.status).toBe(500)
    expect(body.error).toBe('Internal server error')
  })
})

describe('toNameQuery', () => {
  it('quotes each word and lets the last one be unfinished', () => {
    expect(toNameQuery('Robin Ho')).toBe('"Robin" "Ho"*')
    expect(toNameQuery('a"b')).toBe('"a""b"*')
    expect(toNameQuery(' % _ ')).toBeNull()
  })
})
