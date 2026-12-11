import { Inject, Injectable } from '@nestjs/common';
import { RateLimitedException } from '../platform/errors/rate-limited.exception.js';
import { SETTINGS, type AiLimits, type Settings } from '../platform/config/settings.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { CLOCK, type Clock } from '../platform/time/clock.js';
import { RedisConnection } from '../platform/redis/redis-connection.js';

const KEY_PREFIX = 'lighthouse:integrations:v1:ai';
const LEASE_GRACE_MS = 5000;
const CONCURRENCY_RETRY_AFTER_SECONDS = 5;
const REDIS_OUTAGE_RETRY_AFTER_SECONDS = 30;

const ADMISSION_SCRIPT = `
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - windowMs)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now)
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {1, tonumber(oldest[2]) + windowMs - now}
end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then
  return {2, 0}
end
if redis.call('ZCARD', KEYS[3]) >= tonumber(ARGV[5]) then
  return {2, 0}
end
redis.call('ZADD', KEYS[1], now, ARGV[7])
redis.call('ZADD', KEYS[2], now + tonumber(ARGV[6]), ARGV[7])
redis.call('ZADD', KEYS[3], now + tonumber(ARGV[6]), ARGV[7])
redis.call('PEXPIRE', KEYS[1], windowMs)
return {0, 0}
`;

const REFUSED_WINDOW = 1;

interface LimiterKeys {
  readonly rate: string;
  readonly userRunning: string;
  readonly globalRunning: string;
}

export interface Permit {
  release(): Promise<void>;
}

const NO_PERMIT: Permit = { release: async () => undefined };

@Injectable()
export class InvestigationLimiter {
  private readonly limits: AiLimits;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly redis: RedisConnection,
    private readonly logger: StructuredLogger,
  ) {
    this.limits = settings.ai.limits;
  }

  async acquire(user: UserContext, investigationId: string, failClosed: boolean): Promise<Permit> {
    const elapsedMs = startStopwatch();
    try {
      return await this.admit(user, investigationId);
    } catch (error) {
      if (error instanceof RateLimitedException) throw error;
      this.logFailure(elapsedMs(), error);
      if (failClosed) {
        throw new RateLimitedException(
          'The investigation limiter is unavailable',
          REDIS_OUTAGE_RETRY_AFTER_SECONDS,
        );
      }
      return NO_PERMIT;
    }
  }

  private async admit(user: UserContext, investigationId: string): Promise<Permit> {
    const keys = this.keysFor(user);
    const [status, retryAfterMs] = (await this.redis.client.eval(
      ADMISSION_SCRIPT,
      3,
      keys.rate,
      keys.userRunning,
      keys.globalRunning,
      this.clock.now().getTime(),
      this.limits.windowSeconds * 1000,
      this.limits.userMaxPerWindow,
      this.limits.userMaxRunning,
      this.limits.globalMaxRunning,
      this.limits.timeoutMs + LEASE_GRACE_MS,
      investigationId,
    )) as [number, number];
    if (status === 0) return this.permitFor(keys, investigationId);
    throw new RateLimitedException(
      status === REFUSED_WINDOW
        ? 'Too many investigations in the current window'
        : 'Too many investigations running',
      status === REFUSED_WINDOW
        ? Math.max(1, Math.ceil(retryAfterMs / 1000))
        : CONCURRENCY_RETRY_AFTER_SECONDS,
    );
  }

  private permitFor(keys: LimiterKeys, investigationId: string): Permit {
    return {
      release: async () => {
        try {
          await this.redis.client
            .multi()
            .zrem(keys.userRunning, investigationId)
            .zrem(keys.globalRunning, investigationId)
            .exec();
        } catch (error) {
          this.logFailure(0, error);
        }
      },
    };
  }

  private keysFor(user: UserContext): LimiterKeys {
    return {
      rate: `${KEY_PREFIX}:rate:${user.subject}`,
      userRunning: `${KEY_PREFIX}:running:${user.subject}`,
      globalRunning: `${KEY_PREFIX}:running`,
    };
  }

  private logFailure(durationMs: number, error: unknown): void {
    this.logger.warn('investigation limiter failed', {
      dependency: 'redis',
      outcome: 'failed',
      durationMs,
      errorClass: error instanceof Error ? error.constructor.name : typeof error,
    });
  }
}
