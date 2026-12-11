import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvestigationLimiter } from '../../src/ai/investigation-limiter.js';
import type { UserContext } from '../../src/platform/auth/user-context.js';
import { RateLimitedException } from '../../src/platform/errors/rate-limited.exception.js';
import { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { RedisFixture } from '../support/redis-container.js';
import { TEST_SETTINGS } from '../support/test-app.js';

function user(subject: string): UserContext {
  return { subject, username: subject, email: `${subject}@example.test`, role: 'employee' };
}

describe('InvestigationLimiter', () => {
  let redis: RedisFixture;
  let capture: LogCapture;
  let connection: RedisConnection;
  let clock: FakeClock;
  let limiter: InvestigationLimiter;

  beforeAll(async () => {
    redis = await RedisFixture.start();
    capture = new LogCapture();
    connection = await redis.connection(capture.logger);
  });

  afterAll(async () => {
    connection.onModuleDestroy();
    await redis.stop();
  });

  beforeEach(async () => {
    await redis.flush();
    capture.reset();
    clock = new FakeClock();
    limiter = new InvestigationLimiter(TEST_SETTINGS, clock, connection, capture.logger);
  });

  async function refusal(work: Promise<unknown>): Promise<RateLimitedException> {
    const error = await work.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RateLimitedException);
    return error as RateLimitedException;
  }

  it('admits ten investigations per window and refuses the eleventh with the time left', async () => {
    for (let index = 0; index < 10; index += 1) {
      const permit = await limiter.acquire(user('alice'), `id-${index}`, true);
      await permit.release();
      clock.advanceSeconds(10);
    }

    const error = await refusal(limiter.acquire(user('alice'), 'id-10', true));

    expect(error.message).toBe('Too many investigations in the current window');
    expect(error.retryAfterSeconds).toBe(500);
  });

  it('admits again when the oldest investigation leaves the window', async () => {
    for (let index = 0; index < 10; index += 1) {
      await (await limiter.acquire(user('alice'), `id-${index}`, true)).release();
    }
    await refusal(limiter.acquire(user('alice'), 'id-10', true));

    clock.advanceSeconds(601);

    await expect(limiter.acquire(user('alice'), 'id-11', true)).resolves.toBeDefined();
  });

  it('does not count refused attempts against the window', async () => {
    const held = await limiter.acquire(user('alice'), 'id-1', true);
    for (let index = 0; index < 15; index += 1) {
      await refusal(limiter.acquire(user('alice'), `refused-${index}`, true));
    }
    await held.release();

    await expect(limiter.acquire(user('alice'), 'id-2', true)).resolves.toBeDefined();
  });

  it('allows one running investigation per user and frees the slot on release', async () => {
    const first = await limiter.acquire(user('alice'), 'id-1', true);

    const error = await refusal(limiter.acquire(user('alice'), 'id-2', true));
    await limiter.acquire(user('bob'), 'id-3', true);
    await first.release();

    expect(error.message).toBe('Too many investigations running');
    expect(error.retryAfterSeconds).toBe(5);
    await expect(limiter.acquire(user('alice'), 'id-4', true)).resolves.toBeDefined();
  });

  it('allows four running investigations across all users', async () => {
    for (const name of ['u1', 'u2', 'u3', 'u4']) await limiter.acquire(user(name), `id-${name}`, true);

    await refusal(limiter.acquire(user('u5'), 'id-u5', true));
  });

  it('frees the slot of an investigation that never released after its lease', async () => {
    await limiter.acquire(user('alice'), 'id-1', true);

    clock.advanceSeconds(66);

    await expect(limiter.acquire(user('alice'), 'id-2', true)).resolves.toBeDefined();
  });

  describe('when Redis is unavailable', () => {
    let broken: InvestigationLimiter;
    let unreachable: RedisConnection;

    afterEach(() => {
      unreachable.onModuleDestroy();
    });

    beforeEach(() => {
      unreachable = new RedisConnection(
        { ...TEST_SETTINGS, redis: { host: '127.0.0.1', port: 1, sentinels: [] } },
        capture.logger,
      );
      broken = new InvestigationLimiter(TEST_SETTINGS, clock, unreachable, capture.logger);
    });

    it('fails closed for the model mode', async () => {
      const error = await refusal(broken.acquire(user('alice'), 'id-1', true));

      expect(error.retryAfterSeconds).toBe(30);
      expect(capture.lines().some((line) => line.dependency === 'redis' && line.outcome === 'failed')).toBe(true);
    });

    it('fails open for the deterministic mode', async () => {
      const permit = await broken.acquire(user('alice'), 'id-1', false);

      await expect(permit.release()).resolves.toBeUndefined();
    });
  });
});
