import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSettings } from '../../src/platform/config/settings.js';

const database = {
  LIGHTHOUSE_MCP_DB_URL: 'postgresql://db.test:5432/lighthouse',
  LIGHTHOUSE_MCP_DB_USER: 'lighthouse_mcp',
  LIGHTHOUSE_MCP_DB_PASSWORD: 'synthetic',
};

describe('settings', () => {
  it('applies the documented defaults', () => {
    expect(loadSettings(database)).toEqual({
      environment: 'local',
      port: 8082,
      oidcIssuer: 'http://localhost:8180/realms/lighthouse',
      oidcJwkSetUri: 'http://localhost:8180/realms/lighthouse/protocol/openid-connect/certs',
      mcpDatabaseUrl: 'postgresql://db.test:5432/lighthouse',
      mcpDatabaseUser: 'lighthouse_mcp',
      mcpDatabasePassword: 'synthetic',
      redis: { host: '127.0.0.1', port: 6379, sentinels: [] },
      ai: {
        fastMode: false,
        model: 'gpt-6.2-sol',
        routes: {
          light: { model: 'gpt-6.1-terra', effort: 'low' },
          standard: { model: 'gpt-6.2-sol', effort: 'medium' },
          deep: { model: 'gpt-6.2-astra', effort: 'high' },
        },
        mcpUrl: 'http://127.0.0.1:8082/internal/mcp',
        limits: {
          userMaxPerWindow: 10,
          windowSeconds: 600,
          userMaxRunning: 1,
          globalMaxRunning: 4,
          timeoutMs: 240000,
          maxToolCalls: 12,
          maxOutputTokens: 20000,
        },
      },
      voice: {
        model: 'gpt-4o-mini-transcribe',
        speech: { model: 'gpt-4o-mini-tts', voice: 'coral' },
        intent: { model: 'gpt-4.1-mini', timeoutMs: 6000 },
        baseUrl: 'https://api.openai.com/v1',
        timeoutMs: 15000,
        limits: { userMaxPerWindow: 30, speechUserMaxPerWindow: 60, intentUserMaxPerWindow: 120, windowSeconds: 60 },
      },
      insights: {
        baseUrl: 'https://api.openai.com/v1',
        timeoutMs: 30000,
        limits: { userMaxPerWindow: 40, windowSeconds: 60 },
        cover: { model: 'gpt-image-2', timeoutMs: 100000, limits: { userMaxPerWindow: 10, windowSeconds: 600 } },
      },
    });
  });

  it('enables fast mode only for local demos with model authentication', () => {
    const demo = { ...database, LIGHTHOUSE_AI_FAST_MODE: 'true', LIGHTHOUSE_AI_LOCAL_CHATGPT: 'true' };
    expect(loadSettings(demo).ai.fastMode).toBe(true);
    expect(loadSettings({ ...demo, LIGHTHOUSE_AI_FAST_MODE: 'false' }).ai.fastMode).toBe(false);
    expect(() => loadSettings({ ...demo, LIGHTHOUSE_AI_FAST_MODE: 'yes' })).toThrow('must be true or false');
    expect(() => loadSettings({ ...demo, LIGHTHOUSE_ENVIRONMENT: 'production' })).toThrow('only available for local demos');
    expect(() => loadSettings({ ...database, LIGHTHOUSE_AI_FAST_MODE: 'true' })).toThrow('requires model authentication');
  });

  it('reads the insight key, provider and limits from the environment', () => {
    const settings = loadSettings({
      ...database,
      LIGHTHOUSE_INSIGHTS_API_KEY: 'synthetic',
      LIGHTHOUSE_INSIGHTS_BASE_URL: 'http://127.0.0.1:9900/v1/',
      LIGHTHOUSE_INSIGHTS_TIMEOUT_MS: '12000',
      LIGHTHOUSE_INSIGHTS_USER_MAX_PER_WINDOW: '5',
      LIGHTHOUSE_INSIGHTS_WINDOW_SECONDS: '30',
      LIGHTHOUSE_AI_COVER_MODEL: 'gpt-image-2.6-flare',
      LIGHTHOUSE_AI_COVER_TIMEOUT_MS: '90000',
      LIGHTHOUSE_AI_COVER_USER_MAX_PER_WINDOW: '3',
      LIGHTHOUSE_AI_COVER_WINDOW_SECONDS: '300',
    });

    expect(settings.insights).toEqual({
      apiKey: 'synthetic',
      baseUrl: 'http://127.0.0.1:9900/v1',
      timeoutMs: 12000,
      limits: { userMaxPerWindow: 5, windowSeconds: 30 },
      cover: { model: 'gpt-image-2.6-flare', timeoutMs: 90000, limits: { userMaxPerWindow: 3, windowSeconds: 300 } },
    });
  });

  it('refuses a cover model name with unexpected characters', () => {
    expect(() => loadSettings({ ...database, LIGHTHOUSE_AI_COVER_MODEL: 'gpt image/1' })).toThrow('LIGHTHOUSE_AI_COVER_MODEL');
  });

  it('refuses an insight provider that is not https or loopback', () => {
    expect(() => loadSettings({ ...database, LIGHTHOUSE_INSIGHTS_BASE_URL: 'http://api.example.test/v1' })).toThrow('LIGHTHOUSE_INSIGHTS_BASE_URL');
  });

  it('uses the selected local login even when the shell has an API key', () => {
    const env = { ...database, HOME: '/test/home', LIGHTHOUSE_AI_LOCAL_CHATGPT: 'true', OPENAI_API_KEY: 'test' };
    expect(loadSettings(env).ai.auth).toEqual({ codexHome: '/test/home/.codex' });
    expect(loadSettings({ ...env, CODEX_HOME: '/test/profile' }).ai.auth).toEqual({ codexHome: '/test/profile' });
  });

  it.each([{ LIGHTHOUSE_ENVIRONMENT: 'staging' }, { NODE_ENV: 'production' }])(
    'uses the ChatGPT login outside local development',
    (env) => expect(loadSettings({ ...database, ...env, HOME: '/test/home', LIGHTHOUSE_AI_LOCAL_CHATGPT: 'true' }).ai.auth).toEqual({ codexHome: '/test/home/.codex' }),
  );

  it('rejects invalid local login configuration', () => {
    expect(() => loadSettings({ ...database, LIGHTHOUSE_AI_LOCAL_CHATGPT: 'yes' })).toThrow('true or false');
  });

  it.each(['OPENAI_API_KEY', 'CODEX_API_KEY'])('uses %s when local login is disabled', (key) => {
    expect(loadSettings({ ...database, [key]: 'test', LIGHTHOUSE_AI_LOCAL_CHATGPT: 'false' }).ai.auth).toEqual({ apiKey: 'test' });
  });

  it('reads the overrides from the environment', () => {
    const settings = loadSettings({
      ...database,
      LIGHTHOUSE_ENVIRONMENT: 'staging',
      LIGHTHOUSE_OIDC_ISSUER: 'https://id.test/realms/x',
      LIGHTHOUSE_OIDC_JWK_SET_URI: 'https://id.test/jwks',
    });

    expect(settings).toMatchObject({
      environment: 'staging',
      oidcIssuer: 'https://id.test/realms/x',
      oidcJwkSetUri: 'https://id.test/jwks',
    });
  });

  it('fails clearly when the database credential is missing', () => {
    expect(() => loadSettings({ ...database, LIGHTHOUSE_MCP_DB_PASSWORD: undefined })).toThrow(
      'Missing required environment variable LIGHTHOUSE_MCP_DB_PASSWORD',
    );
  });

  it('reads the database password from the file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'settings-'));
    const file = join(directory, 'password');
    writeFileSync(file, 'from-file\n');

    const settings = loadSettings({ ...database, LIGHTHOUSE_MCP_DB_PASSWORD_FILE: file });
    rmSync(directory, { recursive: true });

    expect(settings.mcpDatabasePassword).toBe('from-file');
  });

  it('fails when neither the password nor its file is given', () => {
    expect(() => loadSettings({ ...database, LIGHTHOUSE_MCP_DB_PASSWORD: undefined })).toThrow(
      'LIGHTHOUSE_MCP_DB_PASSWORD_FILE',
    );
  });

  it.each(['http://127.0.0.1:9000/internal/mcp', 'http://localhost:9000/x', 'https://mcp.example.test/x'])(
    'accepts the MCP url %s',
    (url) => {
      expect(loadSettings({ ...database, LIGHTHOUSE_AI_MCP_URL: url }).ai.mcpUrl).toBe(url);
    },
  );

  it.each(['http://mcp.example.test/x', 'http://10.0.0.5:8082/x', 'ftp://127.0.0.1/x'])(
    'refuses the MCP url %s at startup',
    (url) => {
      expect(() => loadSettings({ ...database, LIGHTHOUSE_AI_MCP_URL: url })).toThrow('LIGHTHOUSE_AI_MCP_URL');
    },
  );

  it('reads the model routes in any order', () => {
    const settings = loadSettings({
      ...database,
      LIGHTHOUSE_AI_ROUTES: ' deep=model-c:xhigh, light=model.a:minimal,standard=model_b-2:medium ',
    });

    expect(settings.ai.routes).toEqual({
      light: { model: 'model.a', effort: 'minimal' },
      standard: { model: 'model_b-2', effort: 'medium' },
      deep: { model: 'model-c', effort: 'xhigh' },
    });
  });

  it('uses the default routes when the variable is empty', () => {
    expect(loadSettings({ ...database, LIGHTHOUSE_AI_ROUTES: '' }).ai.routes.light).toEqual({ model: 'gpt-6.1-terra', effort: 'low' });
  });

  it.each([
    ['an unknown tier', 'light=a:low,standard=b:medium,deep=c:high,huge=d:high', 'tier=model:effort'],
    ['an unknown effort', 'light=a:tiny,standard=b:medium,deep=c:high', 'tier=model:effort'],
    ['a missing effort', 'light=a,standard=b:medium,deep=c:high', 'tier=model:effort'],
    ['an empty model', 'light=:low,standard=b:medium,deep=c:high', 'tier=model:effort'],
    ['a model with spaces', 'light=a b:low,standard=b:medium,deep=c:high', 'tier=model:effort'],
    ['a repeated tier', 'light=a:low,light=b:low,standard=b:medium,deep=c:high', 'must not repeat a tier'],
    ['a missing tier', 'light=a:low,standard=b:medium', 'missing the tiers deep'],
    ['a trailing comma', 'light=a:low,standard=b:medium,deep=c:high,', 'tier=model:effort'],
  ])('refuses routes with %s at startup', (_case, routes, message) => {
    expect(() => loadSettings({ ...database, LIGHTHOUSE_AI_ROUTES: routes })).toThrow(message);
  });

  it('reads the voice settings from their own variables', () => {
    const settings = loadSettings({
      ...database,
      LIGHTHOUSE_VOICE_API_KEY: 'voice-key',
      LIGHTHOUSE_VOICE_MODEL: 'other-transcribe',
      LIGHTHOUSE_VOICE_SPEECH_MODEL: 'other-tts',
      LIGHTHOUSE_VOICE_SPEECH_VOICE: 'sage',
      LIGHTHOUSE_VOICE_INTENT_MODEL: 'other-intent',
      LIGHTHOUSE_VOICE_INTENT_TIMEOUT_MS: '3000',
      LIGHTHOUSE_VOICE_BASE_URL: 'http://127.0.0.1:9100/v1/',
      LIGHTHOUSE_VOICE_TIMEOUT_MS: '5000',
      LIGHTHOUSE_VOICE_USER_MAX_PER_WINDOW: '5',
      LIGHTHOUSE_VOICE_SPEECH_USER_MAX_PER_WINDOW: '7',
      LIGHTHOUSE_VOICE_INTENT_USER_MAX_PER_WINDOW: '9',
      LIGHTHOUSE_VOICE_WINDOW_SECONDS: '30',
    });

    expect(settings.voice).toEqual({
      apiKey: 'voice-key',
      model: 'other-transcribe',
      speech: { model: 'other-tts', voice: 'sage' },
      intent: { model: 'other-intent', timeoutMs: 3000 },
      baseUrl: 'http://127.0.0.1:9100/v1',
      timeoutMs: 5000,
      limits: { userMaxPerWindow: 5, speechUserMaxPerWindow: 7, intentUserMaxPerWindow: 9, windowSeconds: 30 },
    });
    expect(settings.ai.auth).toBeUndefined();
  });

  it('keeps the voice key and the investigation key independent', () => {
    const settings = loadSettings({ ...database, OPENAI_API_KEY: 'investigation-key' });

    expect(settings.voice.apiKey).toBeUndefined();
    expect(settings.ai.auth).toEqual({ apiKey: 'investigation-key' });
  });

  it('falls back to the default speech model and voice when their variables are empty', () => {
    const settings = loadSettings({ ...database, LIGHTHOUSE_VOICE_SPEECH_MODEL: '', LIGHTHOUSE_VOICE_SPEECH_VOICE: '' });

    expect(settings.voice.speech).toEqual({ model: 'gpt-4o-mini-tts', voice: 'coral' });
  });

  it.each(['0', '-1', '2.5', 'many'])('refuses a speech limit of %s at startup', (value) => {
    expect(() => loadSettings({ ...database, LIGHTHOUSE_VOICE_SPEECH_USER_MAX_PER_WINDOW: value })).toThrow(
      'LIGHTHOUSE_VOICE_SPEECH_USER_MAX_PER_WINDOW',
    );
  });

  it('falls back to the default intent model when its variable is empty', () => {
    expect(loadSettings({ ...database, LIGHTHOUSE_VOICE_INTENT_MODEL: '' }).voice.intent.model).toBe('gpt-4.1-mini');
  });

  it.each([
    ['LIGHTHOUSE_VOICE_INTENT_USER_MAX_PER_WINDOW', '0'],
    ['LIGHTHOUSE_VOICE_INTENT_USER_MAX_PER_WINDOW', 'many'],
    ['LIGHTHOUSE_VOICE_INTENT_TIMEOUT_MS', '-1'],
    ['LIGHTHOUSE_VOICE_INTENT_TIMEOUT_MS', '2.5'],
  ])('refuses %s=%s at startup', (name, value) => {
    expect(() => loadSettings({ ...database, [name]: value })).toThrow(name);
  });

  it('treats an empty voice key as not configured', () => {
    expect(loadSettings({ ...database, LIGHTHOUSE_VOICE_API_KEY: '' }).voice.apiKey).toBeUndefined();
  });

  it.each(['http://api.example.test/v1', 'http://10.0.0.5/v1', 'ftp://127.0.0.1/v1'])(
    'refuses the voice base url %s at startup',
    (url) => {
      expect(() => loadSettings({ ...database, LIGHTHOUSE_VOICE_BASE_URL: url })).toThrow('LIGHTHOUSE_VOICE_BASE_URL');
    },
  );
});
