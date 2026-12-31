import { StreamTaskSchema, promptFor } from '../../src/lib/llm-tasks'
import { refuseAiCall } from './_ai_limits'
import { type Env, getCompletionsEndpoint, getLlmHeaders, logError, parseJsonBodyWithSchema } from './_helpers'
import { buildProviderErrorResponse } from './_llm_call'

/** Parse a single SSE line from OpenAI into a client-facing SSE chunk, or null to skip */
function parseSSELine(line: string): string | null {
  const trimmed = line.trim()
  if (!trimmed?.startsWith('data: ')) return null

  const data = trimmed.slice(6)
  if (data === '[DONE]') return 'data: {"done":true}\n\n'

  try {
    const parsed = JSON.parse(data) as {
      choices: Array<{ delta: { content?: string } }>
    }
    const token = parsed.choices?.[0]?.delta?.content
    if (token) return `data: ${JSON.stringify({ token })}\n\n`
  } catch {
    // Skip malformed chunks
  }
  return null
}

/** Does one of the streamed AI tasks in src/lib/llm-tasks.ts for a visitor. The prompt is written here. */
export const onRequestPost: PagesFunction<Env> = async (context) => {
  const apiKey = context.env.OPENAI_API_KEY
  if (!apiKey) {
    return Response.json({ error: 'LLM not configured', code: 'NO_API_KEY' }, { status: 500 })
  }

  const body = await parseJsonBodyWithSchema(context.request, StreamTaskSchema)
  if (!body.success) return body.response

  const refusal = await refuseAiCall(context)
  if (refusal) return refusal

  const { system, user, maxTokens } = promptFor(body.data)

  try {
    const openaiResponse = await fetch(getCompletionsEndpoint(context.env), {
      method: 'POST',
      headers: getLlmHeaders(context.env),
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_tokens: maxTokens,
        stream: true,
      }),
    })

    if (!openaiResponse.ok) {
      const errorText = await openaiResponse.text().catch(() => 'Unknown error')
      console.error('OpenAI stream error:', openaiResponse.status, errorText)
      context.waitUntil(logError(context.env, 'llm-stream', 'error', `OpenAI stream error ${openaiResponse.status}`, errorText))

      return buildProviderErrorResponse(openaiResponse.status, errorText)
    }

    // Pipe OpenAI SSE stream to client as our own SSE stream
    const { readable, writable } = new TransformStream()
    const writer = writable.getWriter()
    const encoder = new TextEncoder()

    const processStream = async () => {
      const body = openaiResponse.body
      if (!body) return
      const reader = body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() || ''

          for (const line of lines) {
            const chunk = parseSSELine(line)
            if (!chunk) continue
            await writer.write(encoder.encode(chunk))
          }
        }
      } catch (err) {
        console.error('Stream processing error:', err)
        context.waitUntil(logError(context.env, 'llm-stream', 'error', 'Stream processing error', err))
      } finally {
        await writer.close()
      }
    }

    // Don't await — let it run in background
    context.waitUntil(processStream())

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    })
  } catch (error) {
    console.error('LLM stream error:', error)
    context.waitUntil(logError(context.env, 'llm-stream', 'error', 'LLM stream error', error))
    return Response.json({ error: 'Internal server error' }, { status: 500 })
  }
}
