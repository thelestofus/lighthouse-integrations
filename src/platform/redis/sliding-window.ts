import { randomUUID } from 'node:crypto';
import type { RedisConnection } from './redis-connection.js';

const WINDOW_SCRIPT = `
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - windowMs)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return tonumber(oldest[2]) + windowMs - now
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], windowMs)
return 0
`;

export interface WindowCheck {
  readonly key: string;
  readonly nowMs: number;
  readonly windowMs: number;
  readonly max: number;
}

export async function retryAfterInWindow(redis: RedisConnection, check: WindowCheck): Promise<number> {
  return (await redis.client.eval(WINDOW_SCRIPT, 1, check.key, check.nowMs, check.windowMs, check.max, randomUUID())) as number;
}
