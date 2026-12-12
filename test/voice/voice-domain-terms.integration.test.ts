import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { McpDatabase } from '../../src/mcp/mcp-database.js';
import type { Settings } from '../../src/platform/config/settings.js';
import type { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import { FakeVoiceServer } from '../support/fake-voice-server.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { RedisFixture } from '../support/redis-container.js';
import { createTestApp, TEST_SETTINGS } from '../support/test-app.js';
import { identityClaims, TokenFactory } from '../support/token-factory.js';

const PATH = '/internal/voice/transcriptions';
const AUDIO = Buffer.from('synthetic-webm-audio');

describe('voice transcription with the domain vocabulary', () => {
  let fixture: FixtureDatabase;
  let database: McpDatabase;
  let redis: RedisFixture;
  let connection: RedisConnection;
  let openai: FakeVoiceServer;
  let tokens: TokenFactory;
  let capture: LogCapture;
  let app: INestApplication;

  beforeAll(async () => {
    capture = new LogCapture();
    fixture = await FixtureDatabase.startWithViews(['voice-terms-fixture.sql']);
    database = fixture.mcpDatabase(capture.logger);
    redis = await RedisFixture.start();
    connection = await redis.connection(capture.logger);
    openai = await FakeVoiceServer.start();
    tokens = await TokenFactory.create();
    const settings: Settings = { ...TEST_SETTINGS, voice: { ...TEST_SETTINGS.voice, apiKey: 'synthetic-voice-key', baseUrl: openai.baseUrl } };
    app = await createTestApp(tokens, capture.logger, { settings, database, redis: { client: connection.client }, clock: new FakeClock() });
  });

  afterAll(async () => {
    await app.close();
    await fixture.stop();
    connection.onModuleDestroy();
    await openai.stop();
    await redis.stop();
  });

  beforeEach(async () => {
    await redis.flush();
    openai.reset();
    capture.reset();
  });

  async function transcribe(email: string, role: string, vocabulary?: string): Promise<request.Response> {
    const call = request(app.getHttpServer())
      .post(PATH)
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await tokens.issue({ audience: ['lighthouse-api'], authorizedParty: 'lighthouse-web', claims: identityClaims(email, role) })}`)
      .field('language', 'auto');
    if (vocabulary !== undefined) call.field('vocabulary', vocabulary);
    return call.attach('audio', AUDIO, { filename: 'clip.webm', contentType: 'audio/webm' });
  }

  it('prompts with the business units Training can see and corrects a misheard one', async () => {
    openai.respond({ status: 200, body: JSON.stringify({ text: ' Quem da AZQIRP está atrasado? ' }) });

    const response = await transcribe('training.one@example.test', 'training', 'R088');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: 'Quem da AZQORE está atrasado?' });
    expect(openai.received[0]?.fields.prompt).toBe('R088, AZQORE, finance, ops, training, IFCAM');
    expect(capture.byOperation('voice.transcribe')).toEqual([expect.objectContaining({ outcome: 'success', count: 1 })]);
    expect(capture.raw()).not.toContain('AZQIRP');
  });

  it('gives an employee only the course providers and leaves business unit names as heard', async () => {
    openai.respond({ status: 200, body: JSON.stringify({ text: 'Quem da AZQIRP está atrasado?' }) });

    const response = await transcribe('report.a@example.test', 'employee');

    expect(response.body).toEqual({ text: 'Quem da AZQIRP está atrasado?' });
    expect(openai.received[0]?.fields.prompt).toBe('IFCAM');
  });

  it('returns no text when the transcription only repeats the names the server added', async () => {
    openai.respond({ status: 200, body: JSON.stringify({ text: 'AZQORE, finance, ops.' }) });

    const response = await transcribe('training.one@example.test', 'training');

    expect(response.body).toEqual({ text: '' });
    expect(capture.byOperation('voice.transcribe')).toEqual([expect.objectContaining({ outcome: 'success', reason: 'prompt_echo' })]);
  });
});
