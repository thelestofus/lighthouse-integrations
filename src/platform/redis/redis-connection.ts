import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis, type RedisOptions } from 'ioredis';
import { SETTINGS, type RedisSettings, type Settings } from '../config/settings.js';
import { StructuredLogger } from '../logging/structured-logger.js';

const COMMAND_TIMEOUT_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 5000;

function connectionOptions(settings: RedisSettings): RedisOptions {
  const common: RedisOptions = {
    ...(settings.password ? { password: settings.password } : {}),
    commandTimeout: COMMAND_TIMEOUT_MS,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    retryStrategy: (attempt) => Math.min(attempt * 200, MAX_RECONNECT_DELAY_MS),
  };
  if (settings.sentinels.length > 0) {
    return {
      ...common,
      sentinels: settings.sentinels,
      name: settings.sentinelMasterName ?? 'mymaster',
    };
  }
  return { ...common, host: settings.host, port: settings.port };
}

@Injectable()
export class RedisConnection implements OnModuleDestroy {
  readonly client: Redis;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    logger: StructuredLogger,
  ) {
    this.client = new Redis(connectionOptions(settings.redis));
    this.client.on('error', (error) =>
      logger.warn('redis connection error', {
        dependency: 'redis',
        outcome: 'failed',
        errorClass: error.constructor.name,
      }),
    );
  }

  onModuleDestroy(): void {
    this.client.disconnect();
  }
}
