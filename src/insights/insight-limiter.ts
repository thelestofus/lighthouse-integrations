import { Inject, Injectable } from '@nestjs/common';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type InsightLimits, type Settings } from '../platform/config/settings.js';
import { RateLimitedException } from '../platform/errors/rate-limited.exception.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { RedisConnection } from '../platform/redis/redis-connection.js';
import { retryAfterInWindow } from '../platform/redis/sliding-window.js';
import { CLOCK, type Clock } from '../platform/time/clock.js';

const INSIGHT_KEY_PREFIX = 'lighthouse:integrations:v1:insights:rate';
const COVER_KEY_PREFIX = 'lighthouse:integrations:v1:covers:rate';
const REDIS_OUTAGE_RETRY_AFTER_SECONDS = 30;

@Injectable()
export class InsightLimiter {
  private readonly limits: InsightLimits;
  private readonly coverLimits: InsightLimits;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly redis: RedisConnection,
    private readonly logger: StructuredLogger,
  ) {
    this.limits = settings.insights.limits;
    this.coverLimits = settings.insights.cover.limits;
  }

  admit(user: UserContext): Promise<void> {
    return this.check(user, INSIGHT_KEY_PREFIX, this.limits);
  }

  admitCover(user: UserContext): Promise<void> {
    return this.check(user, COVER_KEY_PREFIX, this.coverLimits);
  }

  private async check(user: UserContext, keyPrefix: string, limits: InsightLimits): Promise<void> {
    const elapsedMs = startStopwatch();
    let retryAfterMs: number;
    try {
      retryAfterMs = await retryAfterInWindow(this.redis, {
        key: `${keyPrefix}:${user.subject}`,
        nowMs: this.clock.now().getTime(),
        windowMs: limits.windowSeconds * 1000,
        max: limits.userMaxPerWindow,
      });
    } catch (error) {
      this.logger.warn('insight limiter failed', {
        dependency: 'redis',
        outcome: 'failed',
        durationMs: elapsedMs(),
        errorClass: error instanceof Error ? error.constructor.name : typeof error,
      });
      throw new RateLimitedException('The insight limiter is unavailable', REDIS_OUTAGE_RETRY_AFTER_SECONDS);
    }
    if (retryAfterMs > 0) {
      throw new RateLimitedException('Too many insight requests in the current window', Math.max(1, Math.ceil(retryAfterMs / 1000)));
    }
  }
}
