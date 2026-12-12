import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Settings, VoiceSettings } from '../../src/platform/config/settings.js';
import type { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import { FAKE_MP3, FakeVoiceServer } from '../support/fake-voice-server.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { RedisFixture } from '../support/redis-container.js';
import { createTestApp, TEST_SETTINGS, UNREACHABLE_REDIS } from '../support/test-app.js';
import { TokenFactory } from '../support/token-factory.js';

const PATH = '/internal/voice/speech';
const API_KEY = 'synthetic-voice-key';
const TEXT = 'Request R088 is waiting for your approval';
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
const PT_INSTRUCTIONS =
  'Fale em português do Brasil, com voz calorosa, natural e conversacional, como uma pessoa a ajudar um colega. Ritmo calmo, sem soar robótico.';
const EN_INSTRUCTIONS = 'Speak in a warm, natural, conversational tone, like a helpful colleague. Calm pace, never robotic.';

interface Caller {
  readonly service?: string;
  readonly user?: string;
}

function binary(response: request.Response, callback: (error: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on('data', (chunk: Buffer) => chunks.push(chunk));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('voice speech', () => {
  let redis: RedisFixture;
  let connection: RedisConnection;
  let openai: FakeVoiceServer;
  let tokens: TokenFactory;
  let capture: LogCapture;
  let app: INestApplication | undefined;

  beforeAll(async () => {
    redis = await RedisFixture.start();
    capture = new LogCapture();
    connection = await redis.connection(capture.logger);
    openai = await FakeVoiceServer.start();
    tokens = await TokenFactory.create();
  });

  afterAll(async () => {
    connection.onModuleDestroy();
    await openai.stop();
    await redis.stop();
  });

  beforeEach(async () => {
    await redis.flush();
    openai.reset();
    capture.reset();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(voice: Partial<VoiceSettings> = {}, redisOverride?: unknown): Promise<INestApplication> {
    const settings: Settings = {
      ...TEST_SETTINGS,
      voice: { ...TEST_SETTINGS.voice, apiKey: API_KEY, baseUrl: openai.baseUrl, ...voice },
    };
    app = await createTestApp(tokens, capture.logger, {
      settings,
      redis: redisOverride ?? { client: connection.client },
      clock: new FakeClock(),
    });
    return app;
  }

  async function defaultCaller(): Promise<Caller> {
    return { service: await tokens.serviceToken(), user: await tokens.userToken(['employee']) };
  }

  async function speak(body: unknown = { text: TEXT, language: 'pt' }, caller?: Caller): Promise<request.Response> {
    const call = request((app ?? (await start())).getHttpServer())
      .post(PATH)
      .buffer(true)
      .parse(binary);
    const { service, user } = caller ?? (await defaultCaller());
    if (service !== undefined) call.set('Authorization', `Bearer ${service}`);
    if (user !== undefined) call.set('X-User-Authorization', `Bearer ${user}`);
    return call.send(body as object);
  }

  async function transcribe(): Promise<request.Response> {
    return request((app ?? (await start())).getHttpServer())
      .post('/internal/voice/transcriptions')
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await tokens.userToken(['employee'])}`)
      .field('language', 'pt')
      .attach('audio', Buffer.from('synthetic-webm-audio'), { filename: 'clip.webm', contentType: 'audio/webm' });
  }

  function problem(response: request.Response): Record<string, unknown> {
    return JSON.parse((response.body as Buffer).toString('utf8')) as Record<string, unknown>;
  }

  function outcomes(): unknown[] {
    return capture.byOperation('voice.speak').map((line) => line.outcome);
  }

  it('sends the model, voice, trimmed text, Portuguese instructions and key and returns the mp3 bytes', async () => {
    const response = await speak({ text: `  ${TEXT}  `, language: 'pt' });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('audio/mpeg');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-length']).toBe(String(FAKE_MP3.length));
    expect((response.body as Buffer).equals(FAKE_MP3)).toBe(true);
    expect(openai.received).toHaveLength(1);
    const forwarded = openai.received[0]!;
    expect(forwarded.path).toBe('/v1/audio/speech');
    expect(forwarded.authorization).toBe(`Bearer ${API_KEY}`);
    expect(forwarded.contentType).toBe('application/json');
    expect(forwarded.json).toEqual({
      model: 'test-tts',
      voice: 'test-voice',
      input: TEXT,
      instructions: PT_INSTRUCTIONS,
      response_format: 'mp3',
    });
    expect(capture.byOperation('voice.speak')).toEqual([
      expect.objectContaining({
        outcome: 'success',
        dependency: 'openai',
        model: 'test-tts',
        language: 'pt',
        inputCharacters: TEXT.length,
        sizeBytes: FAKE_MP3.length,
        status: 200,
        durationMs: expect.any(Number),
      }),
    ]);
    expect(capture.raw()).not.toContain('R088');
    expect(capture.raw()).not.toContain(API_KEY);
  });

  it('sends the English instructions for an English text', async () => {
    const response = await speak({ text: TEXT, language: 'en' });

    expect(response.status).toBe(200);
    expect(openai.received[0]?.json).toMatchObject({ instructions: EN_INSTRUCTIONS, input: TEXT });
  });

  it('accepts a text of exactly 600 characters', async () => {
    const response = await speak({ text: 'x'.repeat(600), language: 'en' });

    expect(response.status).toBe(200);
    expect(openai.received[0]?.json).toMatchObject({ input: 'x'.repeat(600) });
  });

  it.each<[string, unknown]>([
    ['a missing text', { language: 'pt' }],
    ['an empty text', { text: '', language: 'pt' }],
    ['a blank text', { text: '   ', language: 'pt' }],
    ['a text over 600 characters', { text: 'x'.repeat(601), language: 'pt' }],
    ['a text that is not a string', { text: 42, language: 'pt' }],
    ['a missing language', { text: TEXT }],
    ['an unsupported language', { text: TEXT, language: 'es' }],
    ['an uppercase language', { text: TEXT, language: 'PT' }],
  ])('rejects %s with 400', async (_case, body) => {
    const response = await speak(body);

    expect(response.status).toBe(400);
    expect(problem(response)).toMatchObject({ type: 'about:blank', status: 400, instance: PATH });
    expect(openai.received).toEqual([]);
  });

  it('rejects a caller without tokens with 401', async () => {
    const response = await speak(undefined, {});

    expect(response.status).toBe(401);
    expect(openai.received).toEqual([]);
  });

  it('rejects a service token from another client with 403', async () => {
    const response = await speak(undefined, {
      service: await tokens.serviceToken({ authorizedParty: 'lighthouse-web' }),
      user: await tokens.userToken(['employee']),
    });

    expect(response.status).toBe(403);
    expect(openai.received).toEqual([]);
  });

  it('answers 503 without calling OpenAI when no voice key is configured', async () => {
    await start({ apiKey: undefined });

    const response = await speak();

    expect(response.status).toBe(503);
    expect(problem(response)).toMatchObject({ status: 503, detail: 'An unexpected error occurred.' });
    expect(openai.received).toEqual([]);
    expect(outcomes()).toEqual(['not_configured']);
  });

  it.each([400, 500])('answers 503 when OpenAI answers %i', async (status) => {
    openai.respond({ status, body: '{"error":{"message":"synthetic"}}' });

    const response = await speak();

    expect(response.status).toBe(503);
    expect(capture.byOperation('voice.speak')).toEqual([expect.objectContaining({ outcome: 'failed', status })]);
  });

  it('answers 503 when OpenAI returns an empty body', async () => {
    openai.respond({ status: 200, body: Buffer.alloc(0), contentType: 'audio/mpeg' });

    const response = await speak();

    expect(response.status).toBe(503);
    expect(outcomes()).toEqual(['failed']);
  });

  it('accepts an mp3 of exactly 5 MiB', async () => {
    openai.respond({ status: 200, body: Buffer.alloc(MAX_AUDIO_BYTES, 1), contentType: 'audio/mpeg' });

    const response = await speak();

    expect(response.status).toBe(200);
    expect((response.body as Buffer).length).toBe(MAX_AUDIO_BYTES);
  });

  it.each([false, true])('answers 503 when OpenAI returns more than 5 MiB (chunked %s)', async (chunked) => {
    openai.respond({ status: 200, body: Buffer.alloc(MAX_AUDIO_BYTES + 1, 1), contentType: 'audio/mpeg', chunked });

    const response = await speak();

    expect(response.status).toBe(503);
    expect(capture.byOperation('voice.speak')).toEqual([expect.objectContaining({ outcome: 'failed', status: 200 })]);
  });

  it('answers 503 when OpenAI does not answer within the timeout', async () => {
    openai.respond('hang');
    await start({ timeoutMs: 200 });

    const response = await speak();

    expect(response.status).toBe(503);
    expect(outcomes()).toEqual(['timeout']);
  });

  it('refuses the request over the per-user speech window with 429 and Retry-After', async () => {
    await start({ limits: { ...TEST_SETTINGS.voice.limits, speechUserMaxPerWindow: 2 } });
    await speak();
    await speak();

    const response = await speak();

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('60');
    expect(openai.received).toHaveLength(2);
    expect(outcomes()).toEqual(['success', 'success', 'rate_limited']);
  });

  it('counts speech and transcription in separate windows', async () => {
    await start({ limits: { ...TEST_SETTINGS.voice.limits, userMaxPerWindow: 1, speechUserMaxPerWindow: 1 } });

    expect((await transcribe()).status).toBe(200);
    expect((await speak()).status).toBe(200);
    expect((await speak()).status).toBe(429);
    expect((await transcribe()).status).toBe(429);
  });

  it('refuses with 429 and Retry-After when the limiter cannot reach Redis', async () => {
    await start({}, UNREACHABLE_REDIS);

    const response = await speak();

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('30');
    expect(openai.received).toEqual([]);
    expect(outcomes()).toEqual(['rate_limited']);
  });
});
