import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import { TEST_SETTINGS } from './test-app.js';

const REDIS_PORT = 6379;
const LOOPBACK = '127.0.0.1';

function ready(client: Redis): Promise<void> {
  if (client.status === 'ready') return Promise.resolve();
  return new Promise((resolve) => client.once('ready', () => resolve()));
}

export class RedisFixture {
  private constructor(
    private readonly container: StartedTestContainer,
    private readonly password: string,
    private readonly admin: Redis,
  ) {}

  static async start(): Promise<RedisFixture> {
    const password = randomUUID();
    const container = await new GenericContainer('redis:7.4-alpine')
      .withCommand(['redis-server', '--requirepass', password])
      .withExposedPorts(REDIS_PORT)
      .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
      .start();
    const admin = new Redis({
      host: LOOPBACK,
      port: container.getMappedPort(REDIS_PORT),
      password,
    });
    return new RedisFixture(container, password, admin);
  }

  async connection(logger: StructuredLogger): Promise<RedisConnection> {
    const connection = new RedisConnection(
      {
        ...TEST_SETTINGS,
        redis: {
          host: LOOPBACK,
          port: this.container.getMappedPort(REDIS_PORT),
          password: this.password,
          sentinels: [],
        },
      },
      logger,
    );
    await ready(connection.client);
    return connection;
  }

  async flush(): Promise<void> {
    await this.admin.flushall();
  }

  async stop(): Promise<void> {
    this.admin.disconnect();
    await this.container.stop();
  }
}
