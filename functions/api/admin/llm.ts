import { z } from 'zod'
import { type Env, parseJsonBodyWithSchema } from '../_helpers'
import { completeLlm } from '../_llm_call'

const AdminPromptSchema = z.object({
  prompt: z.string().min(1).max(50_000),
  model: z.enum(['gpt-4o', 'gpt-4o-mini']),
  jsonMode: z.boolean().optional(),
})

/** Any prompt, for the admin tools. functions/_middleware.ts asks for the admin password first. */
export const onRequestPost: PagesFunction<Env> = async (context) => {
  const body = await parseJsonBodyWithSchema(context.request, AdminPromptSchema)
  if (!body.success) return body.response

  const { prompt, model, jsonMode = false } = body.data
  return completeLlm(context, { endpoint: 'admin-llm', model, user: prompt, jsonMode })
}
