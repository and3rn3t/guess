import { z } from 'zod'
import { clueReaction_v1, conversationalParse_v1, narrativeExplanation_v1, selfMatchNarrative_v1 } from './prompts/gameplay'
import { attributeAutoFill_v1, attributeQuestions_v1 } from './prompts/teaching'
import type { PromptPair } from './prompts/core'

/**
 * Everything a visitor can ask the AI for. The browser names a task and sends its facts; the
 * server (functions/api/llm.ts and llm-stream.ts) checks them here and writes the prompt itself.
 *
 * In the browser, import only types from this file: the schemas and prompts are for the server.
 */

const CATEGORIES = ['video-games', 'movies', 'anime', 'comics', 'books', 'cartoons', 'tv-shows', 'pop-culture'] as const

const persona = z.enum(['sherlock', 'watson', 'poirot']).optional()
const answer = z.enum(['yes', 'no', 'maybe', 'unknown'])
const name = z.string().min(1).max(200)
const questionText = z.string().max(300)
const attribute = z.string().regex(/^[\w-]{1,64}$/)
const count = z.number().int().min(0).max(1_000_000)
const answered = z.array(z.object({ question: questionText, answer })).max(60)

/** Written out word by word, by /api/llm-stream. */
export const StreamTaskSchema = z.discriminatedUnion('task', [
  z.object({
    task: z.literal('clueReaction'),
    question: questionText,
    answer,
    suspect: name,
    probability: z.number().min(0).max(100),
    remaining: count,
  }),
  z.object({
    task: z.literal('closingStory'),
    character: name,
    won: z.boolean(),
    answers: answered,
    remaining: count,
    persona,
  }),
  z.object({
    task: z.literal('selfMatch'),
    character: name,
    score: z.number().min(0).max(1),
    answers: answered,
    persona,
  }),
])

/** Answered with JSON, by /api/llm. */
export const JsonTaskSchema = z.discriminatedUnion('task', [
  z.object({
    task: z.literal('readAnswer'),
    text: z.string().min(1).max(500),
    question: questionText,
    attribute,
  }),
  z.object({
    task: z.literal('fillAttributes'),
    character: name,
    category: z.enum(CATEGORIES),
    known: z.record(attribute, z.boolean().nullable()).refine((known) => Object.keys(known).length <= 100),
    missing: z.array(attribute).max(100),
  }),
  z.object({
    task: z.literal('writeQuestions'),
    attributes: z.array(z.object({ attribute, percent: z.number().min(0).max(100) })).min(1).max(5),
  }),
])

export type StreamTask = z.infer<typeof StreamTaskSchema>
export type JsonTask = z.infer<typeof JsonTaskSchema>

export interface TaskPrompt extends PromptPair {
  /** The longest answer that is paid for. */
  maxTokens: number
}

export function promptFor(task: StreamTask | JsonTask): TaskPrompt {
  switch (task.task) {
    case 'clueReaction':
      return { ...clueReaction_v1(task), maxTokens: 120 }
    case 'closingStory':
      return {
        ...narrativeExplanation_v1(task.character, task.won, task.answers, task.remaining, task.persona),
        maxTokens: 250,
      }
    case 'selfMatch':
      return { ...selfMatchNarrative_v1(task.character, task.score, task.answers, task.persona), maxTokens: 200 }
    case 'readAnswer':
      return { ...conversationalParse_v1(task.text, task.question, task.attribute), maxTokens: 60 }
    case 'fillAttributes':
      return { ...attributeAutoFill_v1(task.character, task.category, task.known, task.missing), maxTokens: 1500 }
    case 'writeQuestions':
      return { ...attributeQuestions_v1(task.attributes), maxTokens: 500 }
  }
}
