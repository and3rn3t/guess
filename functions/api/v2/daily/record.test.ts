import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildEnv, createTestDb, invokeHandler, type TestDb } from '../../admin/__tests__/harness'
import { loadSession, saveSessionState } from '../_game-engine'
import { finalizeGuessAndSave } from '../game/_guess-flow'
import { onRequestPost as finish } from '../game/result'
import { onRequestPost as start } from '../game/start'
import { getUtcDateKey, pickDailyCharacter } from './_shared'

vi.mock('../_llm-rephrase', () => ({ rephraseQuestionWithCache: async () => null }))

const KEYS = ['isHuman', 'canFly', 'isVillain']

describe('results of the daily challenge', () => {
  let db: TestDb
  let env: Record<string, unknown>
  let cookie: string
  let today: string
  let other: string

  const post = async <T>(handler: typeof start, body: unknown): Promise<T> => {
    const result = await invokeHandler<T>(handler, { env, body, headers: cookie ? { Cookie: cookie } : {} })
    expect(result.status).toBe(200)
    cookie = result.response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    // `start` stores the owner of the game after it has answered
    await new Promise((resolve) => setTimeout(resolve, 5))
    return result.body
  }
  const play = async (characterId: string | undefined, answers: number, guessId: string | null): Promise<string> => {
    const { sessionId } = await post<{ sessionId: string }>(start, { characterId })
    const session = await loadSession(env.GUESS_DB as D1Database, sessionId)
    if (!session) throw new Error('No session')
    session.answers = KEYS.slice(0, answers).map((questionId) => ({ questionId, value: 'yes' as const }))
    await saveSessionState(env.GUESS_DB as D1Database, session)
    if (guessId) {
      const guess = session.characters.find((c) => c.id === guessId)
      if (!guess) throw new Error('No such character')
      await finalizeGuessAndSave({
        db: env.GUESS_DB as D1Database,
        session,
        guess,
        probs: new Map(),
        questionCount: answers,
        remaining: 1,
      })
    }
    return sessionId
  }
  const end = (sessionId: string, correct: boolean) =>
    post<{ dailyRecorded: boolean }>(finish, { sessionId, correct })
  const results = (): unknown[] =>
    db.raw.prepare('SELECT date, character_id, won, questions_asked FROM daily_results').all()

  beforeEach(async () => {
    db = createTestDb()
    env = { ...buildEnv({ db }), COOKIE_SECRET: 'test-secret' }
    cookie = ''
    KEYS.forEach((key) => {
      db.raw.prepare('INSERT OR IGNORE INTO attribute_definitions (key, display_text) VALUES (?, ?)').run(key, key)
      db.raw.prepare('INSERT OR IGNORE INTO questions (id, text, attribute_key) VALUES (?, ?, ?)').run(key, key, key)
    })
    for (const [index, id] of ['mario', 'batman', 'elsa'].entries()) {
      db.raw
        .prepare(
          `INSERT INTO characters (id, name, category, popularity, attribute_count, attributes_json)
           VALUES (?, ?, 'comics', ?, 30, ?)`,
        )
        .run(id, id, 0.9 - index / 10, JSON.stringify(Object.fromEntries(KEYS.map((key, k) => [key, k === index ? 1 : 0]))))
    }
    const picked = await pickDailyCharacter(env.GUESS_DB as D1Database, getUtcDateKey())
    today = picked?.id ?? ''
    other = ['mario', 'batman', 'elsa'].find((id) => id !== today) ?? ''
  })
  afterEach(() => db.close())

  it('records a win with the number of answers the server counted', async () => {
    const { dailyRecorded } = await end(await play(today, 3, today), true)
    expect(dailyRecorded).toBe(true)
    expect(results()).toEqual([{ date: getUtcDateKey(), character_id: today, won: 1, questions_asked: 3 }])
  })

  it.each([
    ['nothing was guessed', null],
    ['the last guess was somebody else', 'other'],
  ])('is no win when %s, whatever the app says', async (_reason, guess) => {
    await end(await play(today, 2, guess && other), true)
    expect(results()).toMatchObject([{ won: 0, questions_asked: 2 }])
  })

  it('records a game that was lost or given up', async () => {
    await end(await play(today, 1, null), false)
    expect(results()).toMatchObject([{ won: 0, questions_asked: 1 }])
  })

  it('keeps the first game of a day', async () => {
    await end(await play(today, 3, today), true)
    await end(await play(today, 1, today), true)
    expect(results()).toMatchObject([{ won: 1, questions_asked: 3 }])
  })

  it('leaves other games off the leaderboard', async () => {
    expect((await end(await play(undefined, 2, today), true)).dailyRecorded).toBe(false)
    expect((await end(await play(other, 2, other), true)).dailyRecorded).toBe(false)
    expect(results()).toEqual([])
  })

  it('still ends the game when the result cannot be recorded', async () => {
    const sessionId = await play(today, 3, today)
    db.raw.exec('DROP TABLE daily_results')
    expect((await end(sessionId, true)).dailyRecorded).toBe(false)
  })
})
