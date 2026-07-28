// Application-level fixed-window rate limiter for the public submission endpoint.
//
// LIMITATION: this is an in-process, single-instance counter. It resets on
// server restart and is NOT shared across multiple instances / serverless
// invocations. It is a reasonable first-line anti-abuse control for a single
// Node process; a production deployment across many instances should back this
// with a shared store (e.g. Redis/Upstash) or an edge/WAF rate limiter.

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

/**
 * @param key      caller identity (e.g. IP, or IP+mobile).
 * @param limit    max requests per window.
 * @param windowMs window length in ms.
 */
export function checkRateLimit(key: string, limit = 10, windowMs = 60_000): RateLimitResult {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (b.count >= limit) {
    return { allowed: false, retryAfterSeconds: Math.ceil((b.resetAt - now) / 1000) };
  }
  b.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Test/maintenance helper — clears all counters. */
export function _resetRateLimits(): void {
  buckets.clear();
}
