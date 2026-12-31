import {
  type Env,
  errorResponse,
  getOrCreateUserId,
  getRequestId,
  internalErrorResponse,
  jsonResponse,
  withRequestId,
  withSetCookie,
  logError,
} from '../../_helpers'
import { getDailyCompletion, getUtcDateKey, pickDailyCharacter } from './_shared'

// Results are recorded by the server itself, when a game ends (../game/result.ts)
export const onRequestGet: PagesFunction<Env> = async (context) => {
  const requestId = getRequestId(context.request)
  const respond = (response: Response): Response => withRequestId(response, requestId)

  try {
    const db = context.env.GUESS_DB
    if (!db) return respond(errorResponse('D1 not configured', 503))

    const { userId, setCookieHeader } = await getOrCreateUserId(context.request, context.env)
    const date = getUtcDateKey()
    const dailyCharacter = await pickDailyCharacter(db, date)
    if (!dailyCharacter) {
      return respond(withSetCookie(errorResponse('No eligible daily challenge character', 503), setCookieHeader))
    }

    const completion = await getDailyCompletion(db, date, userId)

    const payload = {
      date,
      characterId: dailyCharacter.id,
      featuredCharacter: {
        id: dailyCharacter.id,
        name: dailyCharacter.name,
        imageUrl: dailyCharacter.image_url,
      },
      completed: completion != null,
      result: completion
        ? {
            won: completion.won === 1,
            questionsAsked: completion.questions_asked,
            completedAt: completion.completed_at,
          }
        : null,
      revealedCharacter: completion
        ? {
            id: dailyCharacter.id,
            name: dailyCharacter.name,
            imageUrl: dailyCharacter.image_url,
          }
        : null,
    }

    return respond(withSetCookie(jsonResponse(payload), setCookieHeader))
  } catch (error) {
    context.waitUntil(
      logError(
        context.env,
        'daily.get',
        'error',
        'Failed to load daily challenge status',
        error,
        { path: '/api/v2/daily', method: 'GET', requestId },
      ),
    )
    return respond(internalErrorResponse(requestId))
  }
}
