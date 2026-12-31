import {
  type Env,
  jsonResponse,
  errorResponse,
  parseJsonBodyWithSchema,
  getOrCreateUserId,
  getRequestId,
  internalErrorResponse,
  withRequestId,
  withSetCookie,
  sanitizeString,
  d1Query,
  d1Run,
  d1Batch,
  logError,
} from '../../_helpers'
import { countUse, requestNetwork } from '../../_network_limits'
import { RevealRequestSchema } from '../../_schemas'
import { findCandidates } from './_reveal_match'

/** Reveals from one network in an hour. One lost game takes one or two. */
export const HOURLY_REVEALS = 30
const HOUR = 3600

interface PlayerAnswer {
  questionId: string
  value: string
}

interface AttributeRow {
  attribute_key: string
  value: number | null
}

/**
 * Fills the character's unknown attributes from the player's yes and no answers. Known attributes
 * stay as they are: an answer that contradicts one is only counted.
 */
async function learn(
  db: D1Database,
  characterId: string,
  answers: PlayerAnswer[],
  evidence: string,
): Promise<{ attributesFilled: number; discrepancies: number }> {
  const confident = new Map(
    answers.filter((a) => a.value === 'yes' || a.value === 'no').map((a) => [a.questionId, a.value === 'yes' ? 1 : 0]),
  )
  if (confident.size === 0) return { attributesFilled: 0, discrepancies: 0 }

  // Only attributes the game knows, each with the character's value when it has one
  const known = await d1Query<AttributeRow>(
    db,
    `SELECT d.key AS attribute_key, a.value FROM attribute_definitions d
     LEFT JOIN character_attributes a ON a.attribute_key = d.key AND a.character_id = ?
     WHERE d.key IN (SELECT value FROM json_each(?))`,
    [characterId, JSON.stringify([...confident.keys()])],
  )

  const unknown = known.filter((row) => row.value === null)
  const discrepancies = known.filter(
    (row) => row.value !== null && row.value !== confident.get(row.attribute_key),
  ).length

  if (unknown.length > 0) {
    await d1Batch(
      db,
      unknown.map((row) => ({
        sql: `INSERT INTO character_attributes (character_id, attribute_key, value, confidence, evidence)
              VALUES (?, ?, ?, 0.5, ?)
              ON CONFLICT(character_id, attribute_key) DO UPDATE
              SET value = excluded.value, confidence = excluded.confidence, evidence = excluded.evidence
              WHERE character_attributes.value IS NULL`,
        params: [characterId, row.attribute_key, confident.get(row.attribute_key), evidence],
      })),
    )
  }
  return { attributesFilled: unknown.length, discrepancies }
}

// ── POST /api/v2/game/reveal ─────────────────────────────────
// Called when the AI loses and the player says who it was.
// - One character has exactly this name, or the player picked one: learn from the answers
// - Several could be meant: return them as `candidates` and store nothing
// - Nobody has this name, or the player picked "none of these": keep the name for later

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const requestId = getRequestId(context.request)
  const respond = (response: Response): Response => withRequestId(response, requestId)

  try {
    const { GUESS_DB: db, AI_LIMITER: limiter } = context.env
    if (!db) return respond(errorResponse('DB not configured', 503))
    if (!limiter) return respond(errorResponse('Reveals are unavailable', 503))

    const parsed = await parseJsonBodyWithSchema(context.request, RevealRequestSchema)
    if (!parsed.success) return respond(parsed.response)
    const { answers, characterId: pickedId } = parsed.data

    const typedName = sanitizeString(parsed.data.characterName).slice(0, 200)
    if (typedName.length === 0) return respond(errorResponse('characterName is required', 400))

    const network = requestNetwork(context.request)
    const { allowed, retryAfter } = await countUse(limiter, `reveal:${network}`, HOURLY_REVEALS, HOUR)
    if (!allowed) {
      const refusal = errorResponse('Rate limit exceeded', 429)
      refusal.headers.set('Retry-After', String(retryAfter))
      return respond(refusal)
    }

    const { userId, setCookieHeader } = await getOrCreateUserId(context.request, context.env)
    const reply = (body: Record<string, unknown>): Response =>
      withSetCookie(respond(jsonResponse(body)), setCookieHeader)

    const { exact, candidates } = await findCandidates(db, typedName)
    const onlyMatch = exact && candidates.length === 1 ? candidates[0] : null
    const picked = pickedId ? candidates.find((candidate) => candidate.id === pickedId) : null
    if (pickedId && !picked) return respond(errorResponse('That character does not have this name', 400))

    // null is the player's "none of these", and no pick at all still has to be asked
    const character = pickedId === null ? null : (picked ?? onlyMatch)
    if (!character && pickedId === undefined && candidates.length > 0) {
      return reply({
        found: false,
        characterId: null,
        characterName: null,
        attributesFilled: 0,
        discrepancies: 0,
        candidates,
      })
    }

    const { attributesFilled, discrepancies } = character
      ? await learn(db, character.id, answers, `reveal:user=${userId}:${Date.now()}`)
      : { attributesFilled: 0, discrepancies: 0 }

    await d1Run(
      db,
      `INSERT INTO game_reveals (actual_character_name, actual_character_id, answers, attributes_filled, discrepancies, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [typedName, character?.id ?? null, JSON.stringify(answers), attributesFilled, discrepancies, Date.now()],
    )

    return reply({
      found: character !== null,
      characterId: character?.id ?? null,
      characterName: character?.name ?? null,
      attributesFilled,
      discrepancies,
      candidates: [],
    })
  } catch (err) {
    context.waitUntil(logError(context.env, 'reveal', 'error', 'reveal failed', err))
    return respond(internalErrorResponse(requestId))
  }
}
