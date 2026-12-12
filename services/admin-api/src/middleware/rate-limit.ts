import type { Request, Response, NextFunction } from 'express';

interface Bucket {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  check(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const bucket = this.buckets.get(key) ?? { timestamps: [] };
    const cutoff = nowMs - this.windowMs;
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= this.maxRequests) {
      const oldest = bucket.timestamps[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.set(key, bucket);
      return { allowed: false, retryAfterSeconds };
    }

    bucket.timestamps.push(nowMs);
    this.buckets.set(key, bucket);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export function createIpRateLimitMiddleware(
  limiter: SlidingWindowRateLimiter,
  scope: string
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const bodyIp =
      typeof req.body?.ipAddress === 'string' && req.body.ipAddress.trim()
        ? req.body.ipAddress.trim()
        : undefined;
    const key = `${scope}:${bodyIp || req.ip || 'unknown'}`;
    const result = limiter.check(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      return res.status(429).json({
        errorCode: 'rate_limited',
        error: 'Too many authentication attempts. Please try again later.',
      });
    }
    return next();
  };
}
