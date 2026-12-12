import { Inject, Injectable } from '@nestjs/common';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { RateLimitedException } from '../platform/errors/rate-limited.exception.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { RedisConnection } from '../platform/redis/redis-connection.js';
import { retryAfterInWindow } from '../platform/redis/sliding-window.js';
import { CLOCK, type Clock } from '../platform/time/clock.js';

const KEY_PREFIX = 'lighthouse:integrations:v1:voice';
const REDIS_OUTAGE_RETRY_AFTER_SECONDS = 30;

export type VoiceOperation = 'transcription' | 'speech' | 'intent';

interface VoiceCounter {
  readonly key: string;
  readonly userMaxPerWindow: number;
  readonly exceeded: string;
}

@Injectable()
export class VoiceLimiter {
  private readonly windowMs: number;
  private readonly counters: Readonly<Record<VoiceOperation, VoiceCounter>>;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly redis: RedisConnection,
    private readonly logger: StructuredLogger,
  ) {
    const limits = settings.voice.limits;
    this.windowMs = limits.windowSeconds * 1000;
    this.counters = {
      transcription: {
        key: 'rate',
        userMaxPerWindow: limits.userMaxPerWindow,
        exceeded: 'Too many transcriptions in the current window',
      },
      speech: {
        key: 'speech-rate',
        userMaxPerWindow: limits.speechUserMaxPerWindow,
        exceeded: 'Too many speech requests in the current window',
      },
      intent: {
        key: 'intent-rate',
        userMaxPerWindow: limits.intentUserMaxPerWindow,
        exceeded: 'Too many intent requests in the current window',
      },
    };
  }

  async admit(user: UserContext, operation: VoiceOperation): Promise<void> {
    const counter = this.counters[operation];
    const elapsedMs = startStopwatch();
    let retryAfterMs: number;
    try {
      retryAfterMs = await retryAfterInWindow(this.redis, {
        key: `${KEY_PREFIX}:${counter.key}:${user.subject}`,
        nowMs: this.clock.now().getTime(),
        windowMs: this.windowMs,
        max: counter.userMaxPerWindow,
      });
    } catch (error) {
      this.logger.warn('voice limiter failed', {
        dependency: 'redis',
        outcome: 'failed',
        durationMs: elapsedMs(),
        errorClass: error instanceof Error ? error.constructor.name : typeof error,
      });
      throw new RateLimitedException('The voice limiter is unavailable', REDIS_OUTAGE_RETRY_AFTER_SECONDS);
    }
    if (retryAfterMs > 0) {
      throw new RateLimitedException(counter.exceeded, Math.max(1, Math.ceil(retryAfterMs / 1000)));
    }
  }
}
