import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const SETTINGS = Symbol('SETTINGS');

export interface SentinelNode {
  readonly host: string;
  readonly port: number;
}

export interface RedisSettings {
  readonly host: string;
  readonly port: number;
  readonly password?: string;
  readonly sentinelMasterName?: string;
  readonly sentinels: SentinelNode[];
}

export interface AiLimits {
  readonly userMaxPerWindow: number;
  readonly windowSeconds: number;
  readonly userMaxRunning: number;
  readonly globalMaxRunning: number;
  readonly timeoutMs: number;
  readonly maxToolCalls: number;
  readonly maxOutputTokens: number;
}

export type CodexAuth = { apiKey: string } | { codexHome: string };

export interface AiSettings {
  readonly model: string;
  readonly auth?: CodexAuth;
  readonly mcpUrl: string;
  readonly learningUrl?: string;
  readonly limits: AiLimits;
}

export interface Settings {
  readonly environment: string;
  readonly port: number;
  readonly oidcIssuer: string;
  readonly oidcJwkSetUri: string;
  readonly mcpDatabaseUrl: string;
  readonly mcpDatabaseUser: string;
  readonly mcpDatabasePassword: string;
  readonly redis: RedisSettings;
  readonly ai: AiSettings;
}

const DEFAULT_ISSUER = 'http://localhost:8180/realms/lighthouse';
const DEFAULT_MODEL = 'gpt-6.2-sol';

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
}

function secret(env: NodeJS.ProcessEnv, name: string): string {
  const file = env[`${name}_FILE`];
  const value = file ? readFileSync(file, 'utf8').trim() : env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name} or ${name}_FILE`);
  }
  return value;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function isSafeMcpUrl(url: URL): boolean {
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
}

function mcpUrl(value: string): string {
  const url = new URL(value);
  if (!isSafeMcpUrl(url)) {
    throw new Error('LIGHTHOUSE_AI_MCP_URL must be https or point to a loopback host');
  }
  return value;
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Environment variable ${name} must be a positive integer`);
  }
  return parsed;
}

function parseSentinels(value: string | undefined): SentinelNode[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const [host, port] = entry.split(':');
      if (!host || !port || !Number.isInteger(Number(port))) {
        throw new Error('LIGHTHOUSE_REDIS_SENTINELS must be a list of host:port');
      }
      return { host, port: Number(port) };
    });
}

function loadRedis(env: NodeJS.ProcessEnv): RedisSettings {
  const password = env.LIGHTHOUSE_REDIS_PASSWORD;
  const sentinelMasterName = env.LIGHTHOUSE_REDIS_SENTINEL_MASTER;
  return {
    host: env.LIGHTHOUSE_REDIS_HOST ?? '127.0.0.1',
    port: integer(env, 'LIGHTHOUSE_REDIS_PORT', 6379),
    ...(password ? { password } : {}),
    ...(sentinelMasterName ? { sentinelMasterName } : {}),
    sentinels: parseSentinels(env.LIGHTHOUSE_REDIS_SENTINELS),
  };
}

function codexAuth(env: NodeJS.ProcessEnv): CodexAuth | undefined {
  switch (env.LIGHTHOUSE_AI_LOCAL_CHATGPT) {
    case 'true':
      if ((env.LIGHTHOUSE_ENVIRONMENT ?? 'local') !== 'local' || env.NODE_ENV === 'production') {
        throw new Error('LIGHTHOUSE_AI_LOCAL_CHATGPT requires a local development environment');
      }
      return { codexHome: resolve(env.CODEX_HOME || join(env.HOME || homedir(), '.codex')) };
    case undefined:
    case 'false': {
      const apiKey = env.OPENAI_API_KEY || env.CODEX_API_KEY;
      return apiKey ? { apiKey } : undefined;
    }
    default:
      throw new Error('LIGHTHOUSE_AI_LOCAL_CHATGPT must be true or false');
  }
}

function learningUrl(value: string): string {
  const url = new URL(value);
  if (!isSafeMcpUrl(url)) {
    throw new Error('LIGHTHOUSE_LEARNING_URL must be https or point to a loopback host');
  }
  return url.origin;
}

function loadAi(env: NodeJS.ProcessEnv, port: number): AiSettings {
  const auth = codexAuth(env);
  return {
    model: env.LIGHTHOUSE_AI_MODEL ?? DEFAULT_MODEL,
    ...(auth ? { auth } : {}),
    mcpUrl: mcpUrl(env.LIGHTHOUSE_AI_MCP_URL ?? `http://127.0.0.1:${port}/internal/mcp`),
    ...(env.LIGHTHOUSE_LEARNING_URL ? { learningUrl: learningUrl(env.LIGHTHOUSE_LEARNING_URL) } : {}),
    limits: {
      userMaxPerWindow: integer(env, 'LIGHTHOUSE_AI_USER_MAX_PER_WINDOW', 10),
      windowSeconds: integer(env, 'LIGHTHOUSE_AI_WINDOW_SECONDS', 600),
      userMaxRunning: integer(env, 'LIGHTHOUSE_AI_USER_MAX_RUNNING', 1),
      globalMaxRunning: integer(env, 'LIGHTHOUSE_AI_GLOBAL_MAX_RUNNING', 4),
      timeoutMs: integer(env, 'LIGHTHOUSE_AI_TIMEOUT_MS', 60000),
      maxToolCalls: integer(env, 'LIGHTHOUSE_AI_MAX_TOOL_CALLS', 12),
      maxOutputTokens: integer(env, 'LIGHTHOUSE_AI_MAX_OUTPUT_TOKENS', 20000),
    },
  };
}

export function loadSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const oidcIssuer = env.LIGHTHOUSE_OIDC_ISSUER ?? DEFAULT_ISSUER;
  const port = Number(env.PORT ?? 8082);
  return {
    environment: env.LIGHTHOUSE_ENVIRONMENT ?? 'local',
    port,
    oidcIssuer,
    oidcJwkSetUri:
      env.LIGHTHOUSE_OIDC_JWK_SET_URI ?? `${oidcIssuer}/protocol/openid-connect/certs`,
    mcpDatabaseUrl: required(env, 'LIGHTHOUSE_MCP_DB_URL'),
    mcpDatabaseUser: required(env, 'LIGHTHOUSE_MCP_DB_USER'),
    mcpDatabasePassword: secret(env, 'LIGHTHOUSE_MCP_DB_PASSWORD'),
    redis: loadRedis(env),
    ai: loadAi(env, port),
  };
}
