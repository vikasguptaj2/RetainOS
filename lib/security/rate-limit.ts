import { AppError } from "@/lib/utils/errors";

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();

export interface RateLimitConfig {
  key: string;
  maxRequests: number;
  windowMs: number;
}

/**
 * Lightweight sliding-window limiter for auth, upload, and mutation routes.
 * Keeps single-process overhead minimal while avoiding extra infrastructure.
 */
export function enforceRateLimit({
  key,
  maxRequests,
  windowMs,
}: RateLimitConfig): { remaining: number; resetAt: number } {
  const now = Date.now();
  if (buckets.size > 2000) {
    for (const [k, b] of buckets.entries()) {
      if (b.resetAt <= now) {
        buckets.delete(k);
      }
    }
  }
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    const fresh: RateBucket = { count: 1, resetAt: now + windowMs };
    buckets.set(key, fresh);
    return { remaining: maxRequests - 1, resetAt: fresh.resetAt };
  }

  if (existing.count >= maxRequests) {
    throw new AppError(
      "RATE_LIMITED",
      "Too many requests. Please wait a moment and try again.",
      { retryAfterMs: existing.resetAt - now }
    );
  }

  existing.count += 1;
  return {
    remaining: Math.max(0, maxRequests - existing.count),
    resetAt: existing.resetAt,
  };
}
