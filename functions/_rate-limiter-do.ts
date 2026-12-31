/// <reference types="@cloudflare/workers-types" />

interface Usage {
  /** Which stretch of time the count belongs to. */
  period: number
  count: number
}

/**
 * RateLimiter Durable Object: counts requests, one object for each thing that is limited.
 *
 * A Durable Object handles one request at a time, so reading, checking and adding is one step.
 *
 * Requests: POST /?max=N&window=SECONDS (an hour when left out)
 */
export class RateLimiter {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const { searchParams } = new URL(request.url);
    const max = parseInt(searchParams.get("max") ?? "60", 10);
    const windowMs = parseInt(searchParams.get("window") ?? "3600", 10) * 1000;

    const now = Date.now();
    const period = Math.floor(now / windowMs);
    const retryAfter = Math.ceil(((period + 1) * windowMs - now) / 1000);

    const stored = await this.state.storage.get<Usage>("usage");
    const count = stored?.period === period ? stored.count : 0;

    if (count >= max) {
      return Response.json({ allowed: false, remaining: 0, retryAfter });
    }

    // One entry, written over in each period, so the storage never grows
    await this.state.storage.put("usage", { period, count: count + 1 } satisfies Usage);

    return Response.json({ allowed: true, remaining: max - count - 1, retryAfter });
  }
}
