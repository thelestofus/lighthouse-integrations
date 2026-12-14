import type { JWTVerifyGetKey } from 'jose';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CODEX_FACTORY, realCodexFactory, type CodexFactory } from '../../src/ai/codex-agent-runner.js';
import { AppModule } from '../../src/app.module.js';
import { AuthModule } from '../../src/platform/auth/auth.module.js';
import { JWT_KEY_SOURCE } from '../../src/platform/auth/token-verifier.js';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import { CLOCK, systemClock, type Clock } from '../../src/platform/time/clock.js';
import { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import { SETTINGS, type Settings } from '../../src/platform/config/settings.js';
import { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import { ISSUER, type TokenFactory } from './token-factory.js';
import { ProbeController } from './probe.controller.js';

export const TEST_SETTINGS: Settings = {
  environment: 'test',
  port: 0,
  oidcIssuer: ISSUER,
  oidcJwkSetUri: `${ISSUER}/protocol/openid-connect/certs`,
  mcpDatabaseUrl: 'postgresql://localhost:1/unused',
  mcpDatabaseUser: 'unused',
  mcpDatabasePassword: 'unused',
  redis: { host: '127.0.0.1', port: 1, sentinels: [] },
  ai: {
    fastMode: false,
    model: 'test-model',
    routes: {
      light: { model: 'test-light', effort: 'low' },
      standard: { model: 'test-standard', effort: 'medium' },
      deep: { model: 'test-deep', effort: 'high' },
    },
    mcpUrl: 'http://127.0.0.1:1/internal/mcp',
    limits: {
      userMaxPerWindow: 10,
      windowSeconds: 600,
      userMaxRunning: 1,
      globalMaxRunning: 4,
      timeoutMs: 60000,
      maxToolCalls: 12,
      maxOutputTokens: 20000,
    },
  },
  voice: {
    model: 'test-transcribe',
    speech: { model: 'test-tts', voice: 'test-voice' },
    intent: { model: 'test-intent', timeoutMs: 6000 },
    baseUrl: 'http://127.0.0.1:1',
    timeoutMs: 15000,
    limits: { userMaxPerWindow: 30, speechUserMaxPerWindow: 60, intentUserMaxPerWindow: 120, windowSeconds: 60 },
  },
  insights: {
    baseUrl: 'http://127.0.0.1:1',
    timeoutMs: 30000,
    limits: { userMaxPerWindow: 40, windowSeconds: 60 },
    cover: { model: 'test-image', timeoutMs: 30000, limits: { userMaxPerWindow: 10, windowSeconds: 600 } },
  },
};

export interface TestAppOverrides {
  readonly settings?: Settings;
  readonly redis?: unknown;
  readonly database?: McpDatabase;
  readonly codexFactory?: CodexFactory;
  readonly clock?: Clock;
  readonly keySource?: JWTVerifyGetKey;
}

export const UNREACHABLE_REDIS = {
  client: {
    eval: async (): Promise<never> => {
      throw new Error('redis is not available in this test');
    },
    multi: () => {
      throw new Error('redis is not available in this test');
    },
  },
};

export async function createTestApp(
  tokens: TokenFactory,
  logger: StructuredLogger,
  overrides: TestAppOverrides = {},
): Promise<INestApplication> {
  const builder = Test.createTestingModule({
    imports: [AppModule, AuthModule],
    controllers: [ProbeController],
  })
    .overrideProvider(SETTINGS)
    .useValue(overrides.settings ?? TEST_SETTINGS)
    .overrideProvider(StructuredLogger)
    .useValue(logger)
    .overrideProvider(JWT_KEY_SOURCE)
    .useValue(overrides.keySource ?? tokens.keySource)
    .overrideProvider(RedisConnection)
    .useValue(overrides.redis ?? UNREACHABLE_REDIS)
    .overrideProvider(CLOCK)
    .useValue(overrides.clock ?? systemClock)
    .overrideProvider(CODEX_FACTORY)
    .useValue(overrides.codexFactory ?? realCodexFactory);
  if (overrides.database !== undefined) builder.overrideProvider(McpDatabase).useValue(overrides.database);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}
