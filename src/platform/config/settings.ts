import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseModelRoutes, type ModelRoutes } from './model-routes.js';

export const SETTINGS = Symbol('SETTINGS');
export const DEFAULT_AI_MAX_TOOL_CALLS = 12;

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
  readonly fastMode: boolean;
  readonly model: string;
  readonly routes: ModelRoutes;
  readonly auth?: CodexAuth;
  readonly mcpUrl: string;
  readonly learningUrl?: string;
  readonly complianceUrl?: string;
  readonly limits: AiLimits;
}

export interface VoiceLimits {
  readonly userMaxPerWindow: number;
  readonly speechUserMaxPerWindow: number;
  readonly intentUserMaxPerWindow: number;
  readonly windowSeconds: number;
}

export interface SpeechSettings {
  readonly model: string;
  readonly voice: string;
}

export interface IntentSettings {
  readonly model: string;
  readonly timeoutMs: number;
}

export interface VoiceSettings {
  readonly apiKey?: string;
  readonly model: string;
  readonly speech: SpeechSettings;
  readonly intent: IntentSettings;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly limits: VoiceLimits;
}

export interface InsightLimits {
  readonly userMaxPerWindow: number;
  readonly windowSeconds: number;
}

export interface CoverSettings {
  readonly model: string;
  readonly timeoutMs: number;
  readonly limits: InsightLimits;
}

export interface InsightSettings {
  readonly apiKey?: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly limits: InsightLimits;
  readonly cover: CoverSettings;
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
  readonly voice: VoiceSettings;
  readonly insights: InsightSettings;
}

const DEFAULT_ISSUER = 'http://localhost:8180/realms/lighthouse';
const DEFAULT_MODEL = 'gpt-6.2-sol';
const DEFAULT_VOICE_MODEL = 'gpt-4o-mini-transcribe';
const DEFAULT_SPEECH_MODEL = 'gpt-4o-mini-tts';
const DEFAULT_SPEECH_VOICE = 'coral';
const DEFAULT_INTENT_MODEL = 'gpt-4.1-mini';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_COVER_MODEL = 'gpt-image-2';
const MODEL_NAME = /^[A-Za-z0-9._-]{1,128}$/;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
}

function optionalSecret(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const file = env[`${name}_FILE`];
  return (file ? readFileSync(file, 'utf8').trim() : env[name]) || undefined;
}

function secret(env: NodeJS.ProcessEnv, name: string): string {
  const value = optionalSecret(env, name);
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

function serviceUrl(name: string, value: string): string {
  const url = new URL(value);
  if (!isSafeMcpUrl(url)) {
    throw new Error(`${name} must be https or point to a loopback host`);
  }
  return url.origin;
}

function loadAi(env: NodeJS.ProcessEnv, port: number): AiSettings {
  const auth = codexAuth(env);
  const fastMode = env.LIGHTHOUSE_AI_FAST_MODE ?? 'false';
  if (fastMode !== 'true' && fastMode !== 'false') throw new Error('LIGHTHOUSE_AI_FAST_MODE must be true or false');
  if (fastMode === 'true' && (env.LIGHTHOUSE_ENVIRONMENT ?? 'local') !== 'local') {
    throw new Error('LIGHTHOUSE_AI_FAST_MODE is only available for local demos');
  }
  if (fastMode === 'true' && !auth) throw new Error('LIGHTHOUSE_AI_FAST_MODE requires model authentication');
  return {
    fastMode: fastMode === 'true',
    model: env.LIGHTHOUSE_AI_MODEL ?? DEFAULT_MODEL,
    routes: parseModelRoutes(env.LIGHTHOUSE_AI_ROUTES),
    ...(auth ? { auth } : {}),
    mcpUrl: mcpUrl(env.LIGHTHOUSE_AI_MCP_URL ?? `http://127.0.0.1:${port}/internal/mcp`),
    ...(env.LIGHTHOUSE_LEARNING_URL ? { learningUrl: serviceUrl('LIGHTHOUSE_LEARNING_URL', env.LIGHTHOUSE_LEARNING_URL) } : {}),
    ...(env.LIGHTHOUSE_COMPLIANCE_URL ? { complianceUrl: serviceUrl('LIGHTHOUSE_COMPLIANCE_URL', env.LIGHTHOUSE_COMPLIANCE_URL) } : {}),
    limits: {
      userMaxPerWindow: integer(env, 'LIGHTHOUSE_AI_USER_MAX_PER_WINDOW', 10),
      windowSeconds: integer(env, 'LIGHTHOUSE_AI_WINDOW_SECONDS', 600),
      userMaxRunning: integer(env, 'LIGHTHOUSE_AI_USER_MAX_RUNNING', 1),
      globalMaxRunning: integer(env, 'LIGHTHOUSE_AI_GLOBAL_MAX_RUNNING', 4),
      timeoutMs: integer(env, 'LIGHTHOUSE_AI_TIMEOUT_MS', 240000),
      maxToolCalls: integer(env, 'LIGHTHOUSE_AI_MAX_TOOL_CALLS', DEFAULT_AI_MAX_TOOL_CALLS),
      maxOutputTokens: integer(env, 'LIGHTHOUSE_AI_MAX_OUTPUT_TOKENS', 20000),
    },
  };
}

function providerBaseUrl(value: string, variable: string): string {
  if (!isSafeMcpUrl(new URL(value))) {
    throw new Error(`${variable} must be https or point to a loopback host`);
  }
  return value.replace(/\/+$/, '');
}

function loadVoice(env: NodeJS.ProcessEnv): VoiceSettings {
  const apiKey = optionalSecret(env, 'LIGHTHOUSE_VOICE_API_KEY');
  return {
    ...(apiKey ? { apiKey } : {}),
    model: env.LIGHTHOUSE_VOICE_MODEL || DEFAULT_VOICE_MODEL,
    speech: {
      model: env.LIGHTHOUSE_VOICE_SPEECH_MODEL || DEFAULT_SPEECH_MODEL,
      voice: env.LIGHTHOUSE_VOICE_SPEECH_VOICE || DEFAULT_SPEECH_VOICE,
    },
    intent: {
      model: env.LIGHTHOUSE_VOICE_INTENT_MODEL || DEFAULT_INTENT_MODEL,
      timeoutMs: integer(env, 'LIGHTHOUSE_VOICE_INTENT_TIMEOUT_MS', 6000),
    },
    baseUrl: providerBaseUrl(env.LIGHTHOUSE_VOICE_BASE_URL || DEFAULT_OPENAI_BASE_URL, 'LIGHTHOUSE_VOICE_BASE_URL'),
    timeoutMs: integer(env, 'LIGHTHOUSE_VOICE_TIMEOUT_MS', 15000),
    limits: {
      userMaxPerWindow: integer(env, 'LIGHTHOUSE_VOICE_USER_MAX_PER_WINDOW', 30),
      speechUserMaxPerWindow: integer(env, 'LIGHTHOUSE_VOICE_SPEECH_USER_MAX_PER_WINDOW', 60),
      intentUserMaxPerWindow: integer(env, 'LIGHTHOUSE_VOICE_INTENT_USER_MAX_PER_WINDOW', 120),
      windowSeconds: integer(env, 'LIGHTHOUSE_VOICE_WINDOW_SECONDS', 60),
    },
  };
}

function modelName(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const value = env[name] || fallback;
  if (!MODEL_NAME.test(value)) {
    throw new Error(`Environment variable ${name} must be a model name of letters, digits, dots, dashes or underscores`);
  }
  return value;
}

function loadCover(env: NodeJS.ProcessEnv): CoverSettings {
  return {
    model: modelName(env, 'LIGHTHOUSE_AI_COVER_MODEL', DEFAULT_COVER_MODEL),
    timeoutMs: integer(env, 'LIGHTHOUSE_AI_COVER_TIMEOUT_MS', 100000),
    limits: {
      userMaxPerWindow: integer(env, 'LIGHTHOUSE_AI_COVER_USER_MAX_PER_WINDOW', 10),
      windowSeconds: integer(env, 'LIGHTHOUSE_AI_COVER_WINDOW_SECONDS', 600),
    },
  };
}

function loadInsights(env: NodeJS.ProcessEnv): InsightSettings {
  const apiKey = optionalSecret(env, 'LIGHTHOUSE_INSIGHTS_API_KEY');
  return {
    ...(apiKey ? { apiKey } : {}),
    baseUrl: providerBaseUrl(env.LIGHTHOUSE_INSIGHTS_BASE_URL || DEFAULT_OPENAI_BASE_URL, 'LIGHTHOUSE_INSIGHTS_BASE_URL'),
    timeoutMs: integer(env, 'LIGHTHOUSE_INSIGHTS_TIMEOUT_MS', 30000),
    limits: {
      userMaxPerWindow: integer(env, 'LIGHTHOUSE_INSIGHTS_USER_MAX_PER_WINDOW', 40),
      windowSeconds: integer(env, 'LIGHTHOUSE_INSIGHTS_WINDOW_SECONDS', 60),
    },
    cover: loadCover(env),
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
    voice: loadVoice(env),
    insights: loadInsights(env),
  };
}
