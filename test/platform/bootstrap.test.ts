import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApplication } from '../../src/bootstrap.js';
import { SETTINGS } from '../../src/platform/config/settings.js';

const PASSWORD = 'LIGHTHOUSE_MCP_DB_PASSWORD';

describe('bootstrap', () => {
  const original = { ...process.env };

  beforeEach(() => {
    delete process.env.LIGHTHOUSE_MCP_DB_PASSWORD_FILE;
    process.env.LIGHTHOUSE_MCP_DB_URL = 'postgresql://localhost:1/unused';
    process.env.LIGHTHOUSE_MCP_DB_USER = 'unused';
    process.env[PASSWORD] = 'synthetic';
    process.env.LIGHTHOUSE_ENVIRONMENT = 'test';
  });

  afterEach(() => {
    process.env = { ...original };
  });

  it('starts with the database password only in the environment variable and then removes it', async () => {
    const { app, settings } = await createApplication();

    expect(app.get(SETTINGS)).toEqual(settings);
    expect(settings.mcpDatabasePassword).toBe('synthetic');
    expect(process.env[PASSWORD]).toBeUndefined();
    await app.close();
  });

  it('keeps the voice key only in the settings', async () => {
    process.env.LIGHTHOUSE_VOICE_API_KEY = 'synthetic-voice-key';

    const { app, settings } = await createApplication();

    expect(settings.voice.apiKey).toBe('synthetic-voice-key');
    expect(process.env.LIGHTHOUSE_VOICE_API_KEY).toBeUndefined();
    await app.close();
  });
});
