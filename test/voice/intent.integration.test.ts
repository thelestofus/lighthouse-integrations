import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Settings, VoiceSettings } from '../../src/platform/config/settings.js';
import type { RedisConnection } from '../../src/platform/redis/redis-connection.js';
import { chatCompletion, FakeVoiceServer } from '../support/fake-voice-server.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { RedisFixture } from '../support/redis-container.js';
import { createTestApp, TEST_SETTINGS, UNREACHABLE_REDIS } from '../support/test-app.js';
import { TokenFactory } from '../support/token-factory.js';

const PATH = '/internal/voice/intent';
const API_KEY = 'synthetic-voice-key';
const SPEECH = 'abre a página prosperidos';
const OPTIONS = [
  { id: 'n1', name: 'Pedidos' },
  { id: 'b12', name: 'Aprovar pedido' },
];
const SYSTEM_PROMPT =
  "You map one spoken command for the Lighthouse training app to an action. Speech is English or Portuguese (European or Brazilian) and comes from speech-to-text, so words may be merged, split or misheard: compare by sound, e.g. 'prosperidos' = 'pros pedidos' (para os pedidos), 'request page' = 'Requests'. Brazilian contractions: pra=para, pro=para o, pros=para os. Options are what the person can open or press right now, in the interface language, which may differ from the speech language: match meaning across languages ('requests' = 'Pedidos'). press: the person wants to go to, open or activate one of the options; give its id. ask: a question or a request for information, data, a list, a summary or an explanation. none: not understandable or nothing matches. Never pick an option that does not match what was said. Never press anything that deletes, rejects, approves, submits or sends unless the person said that action explicitly. fill: the person wants to write or search for something in one of the options marked [text field]; give its id and put in text only the words to type, without the command words and in the language that was spoken, e.g. 'search for short AI courses on LinkedIn' gives text 'short AI courses on LinkedIn'. text is null for every other action.";
const RESPONSE_FORMAT = {
  type: 'json_schema',
  json_schema: {
    name: 'voice_action',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'option', 'text'],
      properties: {
        action: { type: 'string', enum: ['press', 'fill', 'ask', 'none'] },
        option: { type: ['string', 'null'] },
        text: { type: ['string', 'null'] },
      },
    },
  },
};

interface Caller {
  readonly service?: string;
  readonly user?: string;
}

function options(count: number): { id: string; name: string }[] {
  return Array.from({ length: count }, (_, index) => ({ id: `o${index}`, name: `Option ${index}` }));
}

describe('voice intent', () => {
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

  async function resolve(body: unknown = { speech: SPEECH, options: OPTIONS }, caller?: Caller): Promise<request.Response> {
    const call = request((app ?? (await start())).getHttpServer()).post(PATH);
    const { service, user } = caller ?? (await defaultCaller());
    if (service !== undefined) call.set('Authorization', `Bearer ${service}`);
    if (user !== undefined) call.set('X-User-Authorization', `Bearer ${user}`);
    return call.send(body as object);
  }

  function answer(content: unknown): void {
    openai.respond({ status: 200, body: chatCompletion(JSON.stringify(content)) });
  }

  function outcomes(): unknown[] {
    return capture.byOperation('voice.intent').map((line) => line.outcome);
  }

  function expectNoSensitiveLogs(): void {
    const raw = capture.raw();
    expect(raw).not.toContain('prosperidos');
    expect(raw).not.toContain('Pedidos');
    expect(raw).not.toContain('Aprovar pedido');
    expect(raw).not.toContain(API_KEY);
  }

  it('sends the model, messages, schema and key and returns the pressed option', async () => {
    answer({ action: 'press', option: 'n1' });

    const response = await resolve({ speech: `  ${SPEECH}  `, options: [{ id: 'n1', name: ' Pedidos ' }, OPTIONS[1]] });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({ action: 'press', option: 'n1', text: null });
    expect(openai.received).toHaveLength(1);
    const forwarded = openai.received[0]!;
    expect(forwarded.path).toBe('/v1/chat/completions');
    expect(forwarded.authorization).toBe(`Bearer ${API_KEY}`);
    expect(forwarded.contentType).toBe('application/json');
    expect(forwarded.json).toEqual({
      model: 'test-intent',
      temperature: 0,
      response_format: RESPONSE_FORMAT,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify({ speech: SPEECH, options: OPTIONS }) },
      ],
    });
    expect(capture.byOperation('voice.intent')).toEqual([
      expect.objectContaining({
        outcome: 'success',
        dependency: 'openai',
        model: 'test-intent',
        optionCount: 2,
        inputCharacters: SPEECH.length,
        action: 'press',
        status: 200,
        durationMs: expect.any(Number),
      }),
    ]);
    expectNoSensitiveLogs();
  });

  it('returns the field and the words to type for a fill', async () => {
    answer({ action: 'fill', option: 'n1', text: '  short AI courses on LinkedIn  ' });

    const response = await resolve({ speech: SPEECH, options: OPTIONS });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ action: 'fill', option: 'n1', text: 'short AI courses on LinkedIn' });
    expect(capture.byOperation('voice.intent')).toEqual([expect.objectContaining({ outcome: 'success', action: 'fill' })]);
    expect(capture.raw()).not.toContain('short AI courses');
  });

  it('returns ask without an option even when the model names one', async () => {
    answer({ action: 'ask', option: 'n1' });

    const response = await resolve();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ action: 'ask', option: null, text: null });
    expect(capture.byOperation('voice.intent')).toEqual([expect.objectContaining({ outcome: 'success', action: 'ask' })]);
  });

  it('accepts an empty option list, 80 options and a speech of exactly 500 characters', async () => {
    expect((await resolve({ speech: 'x'.repeat(500), options: [] })).body).toEqual({ action: 'none', option: null, text: null });
    expect((await resolve({ speech: SPEECH, options: options(80) })).status).toBe(200);
    expect(openai.received).toHaveLength(2);
  });

  it.each<[string, string]>([
    ['a pressed id that is not in the options', chatCompletion(JSON.stringify({ action: 'press', option: 'z9' }))],
    ['a press without an option', chatCompletion(JSON.stringify({ action: 'press', option: null }))],
    ['a fill without text', chatCompletion(JSON.stringify({ action: 'fill', option: 'n1', text: null }))],
    ['a fill of an unknown field', chatCompletion(JSON.stringify({ action: 'fill', option: 'z9', text: 'java' }))],
    ['an unknown action', chatCompletion(JSON.stringify({ action: 'delete', option: null }))],
    ['malformed content', chatCompletion('{"action":"press"')],
    ['no content', chatCompletion(null)],
  ])('answers none for %s', async (_case, body) => {
    openai.respond({ status: 200, body });

    const response = await resolve();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ action: 'none', option: null, text: null });
    expect(capture.byOperation('voice.intent')).toEqual([
      expect.objectContaining({ outcome: 'invalid_model_output', action: 'none', optionCount: 2 }),
    ]);
    expectNoSensitiveLogs();
  });

  it.each<[string, unknown]>([
    ['a missing speech', { options: OPTIONS }],
    ['an empty speech', { speech: '', options: OPTIONS }],
    ['a blank speech', { speech: '   ', options: OPTIONS }],
    ['a speech over 500 characters', { speech: 'x'.repeat(501), options: OPTIONS }],
    ['missing options', { speech: SPEECH }],
    ['more than 80 options', { speech: SPEECH, options: options(81) }],
    ['an uppercase id', { speech: SPEECH, options: [{ id: 'N1', name: 'Pedidos' }] }],
    ['an id with four digits', { speech: SPEECH, options: [{ id: 'n1234', name: 'Pedidos' }] }],
    ['an id without digits', { speech: SPEECH, options: [{ id: 'n', name: 'Pedidos' }] }],
    ['duplicate ids', { speech: SPEECH, options: [{ id: 'n1', name: 'Pedidos' }, { id: 'n1', name: 'Cursos' }] }],
    ['a blank option name', { speech: SPEECH, options: [{ id: 'n1', name: '  ' }] }],
    ['an option name over 120 characters', { speech: SPEECH, options: [{ id: 'n1', name: 'x'.repeat(121) }] }],
  ])('rejects %s with 400', async (_case, body) => {
    const response = await resolve(body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ type: 'about:blank', status: 400, instance: PATH });
    expect(openai.received).toEqual([]);
  });

  it('rejects a caller without tokens with 401', async () => {
    const response = await resolve(undefined, {});

    expect(response.status).toBe(401);
    expect(openai.received).toEqual([]);
  });

  it('rejects a service token from another client with 403', async () => {
    const response = await resolve(undefined, {
      service: await tokens.serviceToken({ authorizedParty: 'lighthouse-web' }),
      user: await tokens.userToken(['employee']),
    });

    expect(response.status).toBe(403);
    expect(openai.received).toEqual([]);
  });

  it('answers 503 without calling OpenAI when no voice key is configured', async () => {
    await start({ apiKey: undefined });

    const response = await resolve();

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ status: 503, detail: 'An unexpected error occurred.' });
    expect(openai.received).toEqual([]);
    expect(outcomes()).toEqual(['not_configured']);
  });

  it.each([400, 500])('answers 503 when OpenAI answers %i', async (status) => {
    openai.respond({ status, body: '{"error":{"message":"synthetic"}}' });

    const response = await resolve();

    expect(response.status).toBe(503);
    expect(capture.byOperation('voice.intent')).toEqual([expect.objectContaining({ outcome: 'failed', status })]);
    expectNoSensitiveLogs();
  });

  it('answers 503 when OpenAI answers without choices', async () => {
    openai.respond({ status: 200, body: '{"choices":[]}' });

    const response = await resolve();

    expect(response.status).toBe(503);
    expect(capture.byOperation('voice.intent')).toEqual([expect.objectContaining({ outcome: 'failed', status: 200 })]);
  });

  it('answers 503 when OpenAI does not answer within the intent timeout', async () => {
    openai.respond('hang');
    await start({ intent: { model: 'test-intent', timeoutMs: 200 } });

    const response = await resolve();

    expect(response.status).toBe(503);
    expect(outcomes()).toEqual(['timeout']);
  });

  it('refuses the request over the per-user intent window with 429 and Retry-After', async () => {
    await start({ limits: { ...TEST_SETTINGS.voice.limits, intentUserMaxPerWindow: 2 } });
    await resolve();
    await resolve();

    const response = await resolve();

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('60');
    expect(openai.received).toHaveLength(2);
    expect(outcomes()).toEqual(['success', 'success', 'rate_limited']);
  });

  it('counts intent and speech in separate windows', async () => {
    await start({ limits: { ...TEST_SETTINGS.voice.limits, speechUserMaxPerWindow: 1, intentUserMaxPerWindow: 1 } });
    const speak = async (): Promise<number> =>
      (
        await request(app!.getHttpServer())
          .post('/internal/voice/speech')
          .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
          .set('X-User-Authorization', `Bearer ${await tokens.userToken(['employee'])}`)
          .send({ text: 'Hello', language: 'en' })
      ).status;

    expect(await speak()).toBe(200);
    expect((await resolve()).status).toBe(200);
    expect((await resolve()).status).toBe(429);
    expect(await speak()).toBe(429);
  });

  it('refuses with 429 and Retry-After when the limiter cannot reach Redis', async () => {
    await start({}, UNREACHABLE_REDIS);

    const response = await resolve();

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('30');
    expect(openai.received).toEqual([]);
    expect(outcomes()).toEqual(['rate_limited']);
  });
});
