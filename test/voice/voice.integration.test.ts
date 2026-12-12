import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Settings, VoiceSettings } from '../../src/platform/config/settings.js';
import type { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import { FakeVoiceServer } from '../support/fake-voice-server.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { RedisFixture } from '../support/redis-container.js';
import { createTestApp, TEST_SETTINGS } from '../support/test-app.js';
import { TokenFactory } from '../support/token-factory.js';

const PATH = '/internal/voice/transcriptions';
const API_KEY = 'synthetic-voice-key';
const AUDIO = Buffer.from('synthetic-webm-audio');
const VOCABULARY = 'R088, CERT005, Synthetic Course Title';
const MAX_BYTES = 2 * 1024 * 1024;

interface Upload {
  readonly audio?: Buffer;
  readonly contentType?: string;
  readonly language?: string;
  readonly vocabulary?: string;
}

describe('voice transcription', () => {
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

  async function start(voice: Partial<VoiceSettings> = {}): Promise<INestApplication> {
    const settings: Settings = {
      ...TEST_SETTINGS,
      voice: { ...TEST_SETTINGS.voice, apiKey: API_KEY, baseUrl: openai.baseUrl, ...voice },
    };
    app = await createTestApp(tokens, capture.logger, { settings, redis: { client: connection.client }, clock: new FakeClock() });
    return app;
  }

  async function transcribe(upload: Upload = {}, authenticated = true): Promise<request.Response> {
    const call = request((app ?? (await start())).getHttpServer()).post(PATH);
    if (authenticated) {
      call
        .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
        .set('X-User-Authorization', `Bearer ${await tokens.userToken(['employee'])}`);
    }
    if (upload.language !== '') call.field('language', upload.language ?? 'pt');
    if (upload.vocabulary !== undefined) call.field('vocabulary', upload.vocabulary);
    if (upload.audio !== undefined || upload.contentType !== undefined) {
      call.attach('audio', upload.audio ?? AUDIO, { filename: 'clip.webm', contentType: upload.contentType ?? 'audio/webm' });
    }
    return call;
  }

  function outcomes(): unknown[] {
    return capture.byOperation('voice.transcribe').map((line) => line.outcome);
  }

  it('forwards the audio, model, language, vocabulary and key and returns the trimmed text', async () => {
    openai.respond({ status: 200, body: JSON.stringify({ text: '  Approve request R088  ' }) });
    await start();

    const response = await transcribe({ audio: AUDIO, contentType: 'audio/webm;codecs=opus', vocabulary: VOCABULARY });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: 'Approve request R088' });
    expect(openai.received).toHaveLength(1);
    const forwarded = openai.received[0]!;
    expect(forwarded.path).toBe('/v1/audio/transcriptions');
    expect(forwarded.authorization).toBe(`Bearer ${API_KEY}`);
    expect(forwarded.fields).toEqual({
      model: 'test-transcribe',
      language: 'pt',
      prompt: VOCABULARY,
      response_format: 'json',
    });
    expect(forwarded.file?.name).toBe('audio.webm');
    expect(forwarded.file?.type).toBe('audio/webm');
    expect(forwarded.file?.bytes.equals(AUDIO)).toBe(true);
    expect(capture.byOperation('voice.transcribe')).toEqual([
      expect.objectContaining({
        outcome: 'success',
        model: 'test-transcribe',
        language: 'pt',
        sizeBytes: AUDIO.length,
        durationMs: expect.any(Number),
      }),
    ]);
    expect(capture.raw()).not.toContain('R088');
    expect(capture.raw()).not.toContain(API_KEY);
    expect(capture.raw()).not.toContain('synthetic-webm-audio');
  });

  it('leaves the language out so OpenAI detects it when the caller asks for auto', async () => {
    openai.respond({ status: 200, body: JSON.stringify({ text: 'Farol, abre os pedidos' }) });
    await start();

    const response = await transcribe({ audio: AUDIO, language: 'auto' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: 'Farol, abre os pedidos' });
    expect(openai.received[0]?.fields).not.toHaveProperty('language');
    expect(capture.byOperation('voice.transcribe')).toEqual([expect.objectContaining({ outcome: 'success', language: 'auto' })]);
  });

  it.each([
    ['audio/ogg', 'audio.ogg'],
    ['audio/mp4', 'audio.mp4'],
    ['audio/mpeg', 'audio.mp3'],
    ['audio/wav', 'audio.wav'],
  ])('names a %s upload %s and sends no prompt without vocabulary', async (contentType, name) => {
    const response = await transcribe({ contentType });

    expect(response.status).toBe(200);
    expect(openai.received[0]?.file?.name).toBe(name);
    expect(openai.received[0]?.fields).not.toHaveProperty('prompt');
  });

  it('accepts an upload of exactly 2 MiB', async () => {
    const response = await transcribe({ audio: Buffer.alloc(MAX_BYTES, 1) });

    expect(response.status).toBe(200);
    expect(openai.received[0]?.file?.bytes.length).toBe(MAX_BYTES);
  });

  it('rejects an upload over 2 MiB with 413', async () => {
    const response = await transcribe({ audio: Buffer.alloc(MAX_BYTES + 1, 1) });

    expect(response.status).toBe(413);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(openai.received).toEqual([]);
  });

  it.each<[string, Upload]>([
    ['a missing audio', {}],
    ['an empty audio', { audio: Buffer.alloc(0) }],
    ['an unsupported type', { contentType: 'audio/flac' }],
    ['a text file', { contentType: 'text/plain' }],
    ['a missing language', { audio: AUDIO, language: '' }],
    ['an unsupported language', { audio: AUDIO, language: 'de' }],
    ['a vocabulary over 1000 characters', { audio: AUDIO, vocabulary: 'x'.repeat(1001) }],
  ])('rejects %s with 400', async (_case, upload) => {
    const response = await transcribe(upload);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ type: 'about:blank', status: 400, instance: PATH });
    expect(openai.received).toEqual([]);
  });

  it('rejects a caller without tokens with 401 before reading the audio', async () => {
    const response = await transcribe({ audio: AUDIO }, false);

    expect(response.status).toBe(401);
    expect(openai.received).toEqual([]);
  });

  it('answers 503 without calling OpenAI when no voice key is configured', async () => {
    await start({ apiKey: undefined });

    const response = await transcribe({ audio: AUDIO });

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ status: 503, detail: 'An unexpected error occurred.' });
    expect(openai.received).toEqual([]);
    expect(outcomes()).toEqual(['not_configured']);
  });

  it('answers 503 when OpenAI fails', async () => {
    openai.respond({ status: 500, body: '{"error":{"message":"synthetic"}}' });

    const response = await transcribe({ audio: AUDIO });

    expect(response.status).toBe(503);
    expect(capture.byOperation('voice.transcribe')).toEqual([expect.objectContaining({ outcome: 'failed', status: 500 })]);
  });

  it('answers 503 when OpenAI returns an unexpected body', async () => {
    openai.respond({ status: 200, body: '{"transcript":"wrong field"}' });

    const response = await transcribe({ audio: AUDIO });

    expect(response.status).toBe(503);
    expect(capture.raw()).not.toContain('wrong field');
  });

  it('answers 400 when OpenAI rejects the audio', async () => {
    openai.respond({ status: 400, body: '{"error":{"message":"Audio file is too short"}}' });

    const response = await transcribe({ audio: AUDIO });

    expect(response.status).toBe(400);
    expect(response.body.detail).toBe('The audio could not be transcribed');
    expect(outcomes()).toEqual(['rejected']);
  });

  it('answers 503 when OpenAI does not answer within the timeout', async () => {
    openai.respond('hang');
    await start({ timeoutMs: 200 });

    const response = await transcribe({ audio: AUDIO });

    expect(response.status).toBe(503);
    expect(outcomes()).toEqual(['timeout']);
  });

  it('refuses the request over the per-user window with 429 and Retry-After', async () => {
    await start({ limits: { ...TEST_SETTINGS.voice.limits, userMaxPerWindow: 2 } });
    await transcribe({ audio: AUDIO });
    await transcribe({ audio: AUDIO });

    const response = await transcribe({ audio: AUDIO });

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('60');
    expect(openai.received).toHaveLength(2);
    expect(outcomes()).toEqual(['success', 'success', 'rate_limited']);
  });
});
