import { d1First, d1Query, d1Run, type Env } from '../../_helpers'
import type { GameSession } from '../_engine-types'

export interface DailyCharacter {
  id: string
  name: string
  image_url: string | null
}

function hashDateToSeed(dateKey: string): number {
  let hash = 2166136261
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

export async function pickDailyCharacter(db: D1Database, dateKey: string): Promise<DailyCharacter | null> {
  const candidates = await d1Query<DailyCharacter>(
    db,
    `SELECT id, name, image_url
       FROM characters
      WHERE attribute_count >= ?
      ORDER BY popularity DESC
      LIMIT 500`,
    [20],
  )

  if (candidates.length === 0) return null

  const seed = hashDateToSeed(dateKey)
  const idx = seed % candidates.length
  return candidates[idx] ?? null
}

export async function getDailyCompletion(
  db: D1Database,
  dateKey: string,
  userId: string,
): Promise<{ won: number; questions_asked: number; completed_at: number } | null> {
  try {
    return await d1First<{ won: number; questions_asked: number; completed_at: number }>(
      db,
      `SELECT won, questions_asked, completed_at
         FROM daily_results
        WHERE date = ? AND user_id = ?`,
      [dateKey, userId],
    )
  } catch (error) {
    // Gracefully degrade if the deployment database is missing the daily_results migration.
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('no such table: daily_results')) return null
    throw error
  }
}

/** Today's daily challenge, when `characterId` is its character. */
export async function findDaily(db: D1Database, characterId: string): Promise<GameSession['daily']> {
  const date = getUtcDateKey()
  const today = await pickDailyCharacter(db, date)
  return today?.id === characterId ? { date, characterId } : undefined
}

/**
 * Records a finished game of the daily challenge, from what the server saw. The player says whether
 * the guess was right, and it only counts when the daily character was the last guess. The first
 * game of a day stays. Returns whether this was a daily game.
 */
export async function recordDailyResult(
  db: D1Database,
  session: GameSession,
  userId: string,
  correct: boolean,
): Promise<boolean> {
  if (!session.daily) return false
  const { date, characterId } = session.daily
  const won = correct && session.lastGuessId === characterId
  await d1Run(
    db,
    `INSERT OR IGNORE INTO daily_results (date, user_id, character_id, won, questions_asked, completed_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [date, userId, characterId, won ? 1 : 0, session.answers.length, Date.now()],
  )
  return true
}

export function toUserLabel(userId: string): string {
  return `Player ${userId.slice(0, 8)}`
}

export type DailyEnv = Pick<Env, 'GUESS_DB' | 'COOKIE_SECRET' | 'RATE_LIMITER'>
