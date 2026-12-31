/**
 * Pure transport layer for the v2 server-game API.
 *
 * No React, no toasts, no analytics-side-effects beyond a single
 * `reportFetchError` helper that hands off to the lazy analytics module.
 * Hooks compose these calls and own the UI/state side effects.
 */
import { GAME_API_ENDPOINTS } from "@/lib/constants";
import { httpClient, HttpError, JSON_CONTENT_TYPE } from "@/lib/http";
import {
  StartResponseSchema,
  AnswerResponseSchema,
  SkipResponseSchema,
  RejectGuessResponseSchema,
  ResumeResponseSchema,
  RevealResponseSchema,
  FeedbackResponseSchema,
} from "@/lib/schemas";
import type {
  AnswerValue,
  CharacterCategory,
  DailyChallengeStatus,
  DailyLeaderboardEntry,
  Difficulty,
  GuessReadinessSnapshot,
  Question,
  ReasoningExplanation,
} from "@/lib/types";

export { HttpError };

const analytics = () => import("@/lib/analytics");

export function reportFetchError(endpoint: string, err: unknown): void {
  const status = err instanceof HttpError ? err.status : 0;
  const message = err instanceof Error ? err.message : String(err);
  void analytics().then((m) => m.trackServerError(endpoint, status, message));
}

// ── Response types ───────────────────────────────────────────

export interface StartResponse {
  sessionId: string;
  question: Question;
  reasoning: ReasoningExplanation;
  totalCharacters: number;
  maxQuestions?: number;
}

export interface AnswerResponse {
  type: "question" | "guess" | "contradiction";
  question?: Question;
  reasoning?: ReasoningExplanation;
  character?: {
    id: string;
    name: string;
    category: string;
    imageUrl: string | null;
    trivia?: string[];
  };
  confidence?: number;
  remaining?: number;
  eliminated?: number;
  questionCount?: number;
  guessCount?: number;
  message?: string;
  readiness?: {
    trigger?: GuessReadinessSnapshot["trigger"];
    blockedByRejectCooldown?: boolean;
    rejectCooldownRemaining?: number;
    topProbability?: number;
    gap?: number;
    aliveCount?: number;
    questionsRemaining?: number;
    forced?: boolean;
  };
}

export interface SkipResponse {
  type: "question";
  question: Question;
  reasoning: ReasoningExplanation;
  remaining: number;
  questionCount: number;
  skippedCount: number;
}

export interface RejectGuessResponse {
  type: "question" | "exhausted";
  question?: Question;
  reasoning?: ReasoningExplanation;
  remaining?: number;
  questionCount?: number;
  maxQuestions?: number;
  guessCount?: number;
  rejectCooldownRemaining?: number;
  message?: string;
}

export interface ResumeResponse {
  expired: boolean;
  question?: Question;
  reasoning?: ReasoningExplanation;
  remaining?: number;
  totalCharacters?: number;
  questionCount?: number;
  guessCount?: number;
  answers?: Array<{ questionId: string; value: AnswerValue }>;
}

/** Fills in default values so callers can rely on a complete snapshot. */
export function normalizeReadiness(
  readiness?: Partial<GuessReadinessSnapshot> | null,
): GuessReadinessSnapshot | null {
  if (!readiness) return null;
  return {
    trigger: readiness.trigger ?? "insufficient_data",
    blockedByRejectCooldown: readiness.blockedByRejectCooldown ?? false,
    rejectCooldownRemaining: readiness.rejectCooldownRemaining ?? 0,
    topProbability: readiness.topProbability,
    gap: readiness.gap,
    aliveCount: readiness.aliveCount,
    questionsRemaining: readiness.questionsRemaining,
    forced: readiness.forced,
  };
}

// ── Transport ────────────────────────────────────────────────

export interface StartGameInput {
  categories: CharacterCategory[];
  difficulty: Difficulty;
  characterId?: string;
}

export function startGame(input: StartGameInput): Promise<StartResponse> {
  return httpClient
    .postJson<unknown>(GAME_API_ENDPOINTS.start, {
      categories: input.categories.length ? input.categories : undefined,
      difficulty: input.difficulty,
      characterId: input.characterId ?? undefined,
    })
    .then((raw) => StartResponseSchema.parse(raw));
}

export function submitAnswer(
  sessionId: string,
  value: AnswerValue,
): Promise<AnswerResponse> {
  return httpClient
    .postJson<unknown>(GAME_API_ENDPOINTS.answer, {
      sessionId,
      value,
    })
    .then((raw) => AnswerResponseSchema.parse(raw));
}

/**
 * Skip the current question. Returns `null` for the 409 response (no more
 * questions); throws on any other non-OK status.
 */
export async function skipQuestion(
  sessionId: string,
): Promise<SkipResponse | null> {
  const res = await httpClient.request(GAME_API_ENDPOINTS.skip, {
    method: "POST",
    headers: JSON_CONTENT_TYPE,
    body: JSON.stringify({ sessionId }),
  });
  if (res.status === 409) return null;
  if (!res.ok) throw new HttpError(res.status, "Failed to skip question");
  return SkipResponseSchema.parse(await res.json());
}

export function rejectGuess(
  sessionId: string,
  characterId: string,
): Promise<RejectGuessResponse> {
  return httpClient
    .postJson<unknown>(GAME_API_ENDPOINTS.rejectGuess, {
      sessionId,
      characterId,
    })
    .then((raw) => RejectGuessResponseSchema.parse(raw));
}

export function submitResult(
  sessionId: string,
  correct: boolean,
): Promise<Response> {
  return httpClient.request(GAME_API_ENDPOINTS.result, {
    method: "POST",
    headers: JSON_CONTENT_TYPE,
    body: JSON.stringify({ sessionId, correct }),
  });
}

export function resumeGame(sessionId: string): Promise<ResumeResponse | null> {
  return httpClient
    .request(GAME_API_ENDPOINTS.resume, {
      method: "POST",
      headers: JSON_CONTENT_TYPE,
      body: JSON.stringify({ sessionId }),
    })
    .then((res) =>
      res.ok
        ? (res.json() as Promise<unknown>).then((raw) =>
            ResumeResponseSchema.parse(raw),
          )
        : null,
    );
}

export interface RevealCandidate {
  id: string;
  name: string;
  category: string;
  imageUrl: string | null;
}

export interface RevealResponse {
  found: boolean;
  characterId?: string | null;
  characterName?: string | null;
  attributesFilled?: number;
  discrepancies?: number;
  /** Characters the name can mean. When there are any, nothing was stored yet. */
  candidates?: RevealCandidate[];
}

export interface FeedbackResponse {
  success: boolean;
}

export function revealCharacter(
  characterName: string,
  answers: Array<{ questionId: string; value: string }>,
  /** The candidate the player picked, or null for "none of these". */
  characterId?: string | null,
): Promise<RevealResponse> {
  return httpClient
    .postJson<unknown>(GAME_API_ENDPOINTS.reveal, {
      characterName,
      answers,
      characterId,
    })
    .then((raw) => RevealResponseSchema.parse(raw));
}

export function submitGameFeedback(
  sessionId: string,
  rating: number,
  feedbackText?: string,
): Promise<FeedbackResponse> {
  return httpClient
    .postJson<unknown>(GAME_API_ENDPOINTS.feedback, {
      sessionId,
      rating,
      feedbackText: feedbackText?.trim() || undefined,
    })
    .then((raw) => FeedbackResponseSchema.parse(raw));
}

interface DailyLeaderboardResponse {
  date: string;
  leaderboard: DailyLeaderboardEntry[];
}

export function fetchDailyChallengeStatus(): Promise<DailyChallengeStatus> {
  return httpClient.getJson<DailyChallengeStatus>(GAME_API_ENDPOINTS.daily);
}

export function recordDailyChallengeResult(
  won: boolean,
  questionsAsked: number,
): Promise<{ ok: boolean; date: string; characterId: string }> {
  return httpClient.postJson<{
    ok: boolean;
    date: string;
    characterId: string;
  }>(GAME_API_ENDPOINTS.daily, { won, questionsAsked });
}

export function fetchDailyLeaderboard(
  date?: string,
): Promise<DailyLeaderboardResponse> {
  const qs = date ? `?date=${encodeURIComponent(date)}` : "";
  return httpClient.getJson<DailyLeaderboardResponse>(
    `${GAME_API_ENDPOINTS.dailyLeaderboard}${qs}`,
  );
}
