import type { RolePolicy } from '../../src/ai/role-policy.js';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { CodexFactory } from '../../src/ai/codex-agent-runner.js';
import type { McpDatabase } from '../../src/mcp/mcp-database.js';
import type { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import type { Clock } from '../../src/platform/time/clock.js';
import type { AiLimits, CodexAuth, Settings } from '../../src/platform/config/settings.js';
import { identityClaims, TokenFactory } from './token-factory.js';
import { createTestApp, TEST_SETTINGS } from './test-app.js';
import type { LogCapture } from './log-capture.js';

export const START_OF_WEEK = new Date('2030-05-20T09:00:00Z');

export class FakeClock implements Clock {
  constructor(private current: Date = START_OF_WEEK) {}

  now(): Date {
    return this.current;
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

export interface HarnessOptions {
  readonly fastMode?: boolean;
  readonly auth?: CodexAuth;
  readonly limits?: Partial<AiLimits>;
  readonly codexFactory?: CodexFactory;
}

export class InvestigationHarness {
  private constructor(
    readonly app: INestApplication,
    readonly tokens: TokenFactory,
    readonly clock: FakeClock,
  ) {}

  static async create(
    capture: LogCapture,
    database: McpDatabase,
    redis: RedisConnection,
    options: HarnessOptions = {},
  ): Promise<InvestigationHarness> {
    const tokens = await TokenFactory.create();
    const clock = new FakeClock();
    const settings: Settings = {
      ...TEST_SETTINGS,
      ai: {
        ...TEST_SETTINGS.ai,
        fastMode: options.fastMode ?? TEST_SETTINGS.ai.fastMode,
        ...(options.auth === undefined ? {} : { auth: options.auth }),
        limits: { ...TEST_SETTINGS.ai.limits, ...options.limits },
      },
    };
    const app = await createTestApp(tokens, capture.logger, {
      settings,
      database,
      redis,
      clock,
      ...(options.codexFactory === undefined ? {} : { codexFactory: options.codexFactory }),
    });
    return new InvestigationHarness(app, tokens, clock);
  }

  async ask(email: string, role: string, question: string, policy?: RolePolicy, scenarioId?: string): Promise<request.Response> {
    return request(this.app.getHttpServer())
      .post('/internal/ai/investigations')
      .set('Authorization', `Bearer ${await this.tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await this.userToken(email, role)}`)
      .send({ question, policy, scenarioId });
  }

  async askStream(email: string, role: string, question: string, policy?: RolePolicy): Promise<request.Response> {
    return request(this.app.getHttpServer())
      .post('/internal/ai/investigations/stream')
      .set('Authorization', `Bearer ${await this.tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await this.userToken(email, role)}`)
      .buffer(true)
      .parse((response, done) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
        });
        response.on('end', () => done(null, text));
      })
      .send({ question, policy });
  }

  userToken(email: string, role: string): Promise<string> {
    return this.tokens.issue({
      audience: ['lighthouse-api'],
      authorizedParty: 'lighthouse-web',
      claims: identityClaims(email, role),
    });
  }

  async close(): Promise<void> {
    await this.app.close();
  }
}
