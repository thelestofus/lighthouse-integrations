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
        model: 'gpt-6.2-sol',
        mcpUrl: 'http://127.0.0.1:8082/internal/mcp',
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
    });
  });

  it('uses the selected local login even when the shell has an API key', () => {
    const env = { ...database, HOME: '/test/home', LIGHTHOUSE_AI_LOCAL_CHATGPT: 'true', OPENAI_API_KEY: 'test' };
    expect(loadSettings(env).ai.auth).toEqual({ codexHome: '/test/home/.codex' });
    expect(loadSettings({ ...env, CODEX_HOME: '/test/profile' }).ai.auth).toEqual({ codexHome: '/test/profile' });
  });

  it.each([{ LIGHTHOUSE_ENVIRONMENT: 'staging' }, { NODE_ENV: 'production' }])(
    'rejects local login outside local development',
    (env) => expect(() => loadSettings({ ...database, ...env, LIGHTHOUSE_AI_LOCAL_CHATGPT: 'true' })).toThrow('local development'),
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
});
