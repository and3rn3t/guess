import {
  type Env,
  getCompletionsEndpoint,
  getLlmHeaders,
  getOrCreateUserId,
  withSetCookie,
  sanitizeString,
  logError,
} from "./_helpers";
import { recordLLMUsage, type RetryOutcome } from "./_llm_metrics";

const MAX_RETRIES = 2;
const RETRY_DELAYS = [1000, 3000];
const CACHE_MAX_AGE = 86400; // 24 hours (seconds)
async function sha256CacheKey(str: string): Promise<string> {
  const encoded = new TextEncoder().encode(str);
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
  const hex = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return "cache:llm:" + hex;
}

/** Sleep utility for retry delays */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyRetryStatus(status: number): Exclude<RetryOutcome, "none" | "mixed"> {
  if (status === 429) return "429";
  if (status >= 500 && status <= 599) return "5xx";
  return "other";
}

function mergeRetryOutcome(
  current: RetryOutcome,
  next: Exclude<RetryOutcome, "none" | "mixed">,
): RetryOutcome {
  if (current === "none") return next;
  if (current === next) return current;
  return "mixed";
}

/** Call OpenAI with retries on transient errors */
async function callOpenAIWithRetry(
  endpoint: string,
  headers: Record<string, string>,
  openaiBody: Record<string, unknown>,
): Promise<{ response: Response; retryCount: number; retryOutcome: RetryOutcome }> {
  let lastResponse: Response | null = null;
  let retryCount = 0;
  let retryOutcome: RetryOutcome = "none";

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(openaiBody),
    });

    if (response.ok) return { response, retryCount, retryOutcome };

    lastResponse = response;
    const retryable = [429, 500, 503].includes(response.status);
    if (!retryable || attempt === MAX_RETRIES) break;

    retryCount += 1;
    retryOutcome = mergeRetryOutcome(retryOutcome, classifyRetryStatus(response.status));
    await sleep(RETRY_DELAYS[attempt]);
  }

  // unreachable: loop always runs at least once
  if (!lastResponse) throw new Error("No response from OpenAI");
  return { response: lastResponse, retryCount, retryOutcome };
}

/** Check Cloudflare edge cache, returning cached Response or null */
async function checkEdgeCache(
  cacheKey: string,
  requestUrl: string,
): Promise<Response | null> {
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheUrl = new URL(`/cache/${cacheKey}`, requestUrl).toString();
  const cached = await cache.match(new Request(cacheUrl));
  if (!cached) return null;
  const body = await cached.text();
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain",
      "X-Cache": "HIT",
      "X-LLM-Retry-Count": "0",
    },
  });
}

/** Write response to Cloudflare edge cache */
async function putEdgeCache(
  cacheKey: string,
  requestUrl: string,
  content: string,
): Promise<void> {
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheUrl = new URL(`/cache/${cacheKey}`, requestUrl).toString();
  const response = new Response(content, {
    headers: {
      "Content-Type": "text/plain",
      "Cache-Control": `public, max-age=${CACHE_MAX_AGE}`,
    },
  });
  await cache.put(new Request(cacheUrl), response);
}

export interface LlmCall {
  /** Names the caller in the cost figures. */
  endpoint: string;
  model: string;
  system?: string;
  user: string;
  jsonMode: boolean;
  /** The longest answer that is paid for. */
  maxTokens?: number;
}

/** Build the OpenAI request payload */
function buildOpenAIPayload(call: LlmCall): Record<string, unknown> {
  const messages: Array<{ role: string; content: string }> = [];
  if (call.system) {
    messages.push({ role: "system", content: sanitizeString(call.system) });
  }
  messages.push({ role: "user", content: call.user });

  const body: Record<string, unknown> = { model: call.model, messages };
  if (call.maxTokens) body.max_tokens = call.maxTokens;
  if (call.jsonMode) body.response_format = { type: "json_object" };
  return body;
}

interface ProcessSuccessInput {
  data: {
    choices: Array<{ message: { content: string } }>;
    usage?: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    };
  };
  cacheKey: string;
  request: Request;
  env: Env;
  model: string;
  endpoint: string;
  retryCount: number;
  retryOutcome: RetryOutcome;
}

/** Process successful OpenAI response: cache + track tokens + return */
async function processSuccess({
  data,
  cacheKey,
  request,
  env,
  model,
  endpoint,
  retryCount,
  retryOutcome,
}: ProcessSuccessInput): Promise<Response> {
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    return Response.json(
      { error: "Empty response from LLM", code: "EMPTY_RESPONSE" },
      { status: 502 },
    );
  }

  // Cache at the edge (non-blocking)
  putEdgeCache(cacheKey, request.url, content).catch(() => {});

  const responseHeaders: Record<string, string> = {
    "Content-Type": "text/plain",
    "X-Cache": "MISS",
    "X-LLM-Retry-Count": String(retryCount),
  };

  // Resolve stable cookie-based user ID for analytics + Set-Cookie on response.
  const { userId, setCookieHeader } = await getOrCreateUserId(request, env);

  if (data.usage) {
    responseHeaders["X-Token-Usage"] = JSON.stringify(data.usage);
    // Analytics Engine is the source of truth for cost dashboards
    recordLLMUsage(env.LLM_COSTS, {
      model,
      userId,
      usage: data.usage,
      cacheStatus: "MISS",
      endpoint,
      retryCount,
      retryOutcome,
    });
  }

  return withSetCookie(new Response(content, { headers: responseHeaders }), setCookieHeader);
}

async function handleCacheHitResponse(
  cacheKey: string,
  request: Request,
  env: Env,
  { model, endpoint }: LlmCall,
): Promise<Response | null> {
  const cacheHit = await checkEdgeCache(cacheKey, request.url).catch(() => null);
  if (!cacheHit) return null;

  // I.2: record HIT with zero tokens so HIT/MISS ratio is queryable in AE.
  const { userId: cachedUserId, setCookieHeader: cachedCookieHeader } =
    await getOrCreateUserId(request, env);
  recordLLMUsage(env.LLM_COSTS, {
    model,
    userId: cachedUserId,
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    cacheStatus: "HIT",
    endpoint,
    retryCount: 0,
    retryOutcome: "none",
  });

  return withSetCookie(cacheHit, cachedCookieHeader);
}

async function recordProviderErrorUsage(
  request: Request,
  env: Env,
  { model, endpoint }: LlmCall,
  retryCount: number,
  retryOutcome: RetryOutcome,
): Promise<void> {
  const { userId } = await getOrCreateUserId(request, env);
  recordLLMUsage(env.LLM_COSTS, {
    model,
    userId,
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    cacheStatus: "MISS",
    endpoint,
    retryCount,
    retryOutcome,
  });
}

export function buildProviderErrorResponse(status: number, errorText: string): Response {
  // Surface specific error codes to the client.
  if (status === 429) {
    const isQuota = errorText.includes("insufficient_quota");
    return Response.json(
      {
        error: isQuota
          ? "API quota exceeded — please check billing"
          : "Rate limited by LLM provider",
        code: isQuota ? "QUOTA_EXCEEDED" : "RATE_LIMITED",
      },
      { status: 429 },
    );
  }

  return Response.json(
    { error: "LLM provider error", code: "PROVIDER_ERROR" },
    { status: 502 },
  );
}

/** Ask the model once: from the cache when it answered the same before, and recorded either way. */
export async function completeLlm(
  { request, env, waitUntil }: Pick<EventContext<Env, string, unknown>, "request" | "env" | "waitUntil">,
  call: LlmCall,
): Promise<Response> {
  if (!env.OPENAI_API_KEY) {
    return Response.json({ error: "LLM not configured", code: "NO_API_KEY" }, { status: 500 });
  }

  const payload = buildOpenAIPayload(call);
  const cacheKey = await sha256CacheKey(JSON.stringify(payload));
  const cacheHitResponse = await handleCacheHitResponse(cacheKey, request, env, call);
  if (cacheHitResponse) return cacheHitResponse;

  try {
    // AI.1: ask the AI Gateway to also cache identical requests, as long as the edge cache does, so
    // a miss at the edge can still hit the gateway instead of paying for a call.
    const { response, retryCount, retryOutcome } = await callOpenAIWithRetry(
      getCompletionsEndpoint(env),
      getLlmHeaders(env, CACHE_MAX_AGE),
      payload,
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      console.error("OpenAI API error:", response.status, errorText);
      waitUntil(logError(env, call.endpoint, "error", `OpenAI API error ${response.status}`, errorText));
      await recordProviderErrorUsage(request, env, call, retryCount, retryOutcome).catch(() => {});
      return buildProviderErrorResponse(response.status, errorText);
    }

    const data: ProcessSuccessInput["data"] = await response.json();
    return await processSuccess({
      data,
      cacheKey,
      request,
      env,
      model: call.model,
      endpoint: call.endpoint,
      retryCount,
      retryOutcome,
    });
  } catch (error) {
    console.error("LLM proxy error:", error);
    waitUntil(logError(env, call.endpoint, "error", "LLM proxy error", error));
    return Response.json({ error: "Internal server error", code: "INTERNAL" }, { status: 500 });
  }
}
