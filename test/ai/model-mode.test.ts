import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { INestApplication } from '@nestjs/common';
import { existsSync, readdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodexFactory } from '../../src/ai/codex-agent-runner.js';
import { MCP_BEARER_ENV_VAR } from '../../src/ai/codex-thread-config.js';
import { McpSessionStore } from '../../src/mcp/mcp-session-store.js';
import type { UserContext } from '../../src/platform/auth/user-context.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { InvestigationHarness } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { RedisFixture } from '../support/redis-container.js';
import request from 'supertest';

const API_KEY = 'sk-synthetic-test-key';
const DATABASE_SECRET = 'synthetic-database-secret';
const OBLIGATION_ONE = '00000000-0000-0000-0000-00000000b001';
const OBLIGATION_TWO = '00000000-0000-0000-0000-00000000b002';

function person(email: string, role: UserContext['role']): UserContext {
  return { subject: `subject-${email}`, username: email, email, role };
}

function bearerOf(options: Parameters<CodexFactory>[0]): string {
  return options.env?.[MCP_BEARER_ENV_VAR] ?? '';
}

async function callTool(url: string, bearer: string, sql: string): Promise<unknown> {
  const client = new Client({ name: 'fake-codex', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
    }),
  );
  try {
    const result = await client.callTool({ name: 'run_sql', arguments: { sql } });
    const [content] = result.content as { text: string }[];
    return JSON.parse(content?.text ?? 'null');
  } finally {
    await client.close();
  }
}

describe('model mode with a fake Codex client', () => {
  let database: FixtureDatabase;
  let redis: RedisFixture;
  let capture: LogCapture;
  let harness: InvestigationHarness;
  let app: INestApplication;
  let mcpUrl: string;
  let factoryCalls: { options: Parameters<CodexFactory>[0]; threadOptions: Record<string, unknown> }[];
  let behavior: (bearer: string) => Promise<{ finalResponse: string; usage: { input_tokens: number; output_tokens: number } | null }>;
  let workingDirectoriesSeen: { path: string; entries: string[] }[];

  const fakeFactory: CodexFactory = (options) => ({
    startThread: (threadOptions = {}) => {
      factoryCalls.push({ options, threadOptions: threadOptions as Record<string, unknown> });
      return {
        run: async () => {
          const directory = String(threadOptions.workingDirectory);
          workingDirectoriesSeen.push({ path: directory, entries: readdirSync(directory) });
          const turn = await behavior(bearerOf(options));
          return {
            finalResponse: turn.finalResponse,
            usage: turn.usage === null ? null : { ...turn.usage, cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_output_tokens: 0 },
          };
        },
      };
    },
  });

  beforeAll(async () => {
    database = await FixtureDatabase.startWithViews();
    redis = await RedisFixture.start();
    capture = new LogCapture();
    harness = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { auth: { apiKey: API_KEY }, codexFactory: fakeFactory, limits: { maxOutputTokens: 500 } },
    );
    app = harness.app;
    await app.listen(0, '127.0.0.1');
    mcpUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/internal/mcp`;
  });

  afterAll(async () => {
    await harness.close();
    await redis.stop();
    await database.stop();
  });

  beforeEach(async () => {
    await redis.flush();
    capture.reset();
    factoryCalls = [];
    workingDirectoriesSeen = [];
    vi.stubEnv('LIGHTHOUSE_MCP_DB_PASSWORD', DATABASE_SECRET);
    vi.stubEnv('LIGHTHOUSE_MCP_DB_URL', `postgresql://user:${DATABASE_SECRET}@db.test/x`);
    vi.stubEnv('LIGHTHOUSE_MCP_DB_USER', 'lighthouse_mcp');
    vi.stubEnv('OPENAI_API_KEY', API_KEY);
    behavior = async (bearer) => {
      const total = (await callTool(
        mcpUrl,
        bearer,
        'select id, count(*) over () as total from analytics.obligations order by id',
      )) as { rows: { total: string }[] };
      return {
        finalResponse: JSON.stringify({
          answer: `You have ${total.rows[0]?.total} obligations. Data as of the freshness view.`,
          evidence: [
            { label: 'Obligations', view: 'obligations', rowIds: [OBLIGATION_ONE, OBLIGATION_TWO, '99'], sourceRefs: [] },
            { label: 'Invented', view: 'people', rowIds: ['1'], sourceRefs: [] },
          ],
        }),
        usage: { input_tokens: 120, output_tokens: 80 },
      };
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('runs the model through the MCP session of the person and reports usage', async () => {
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      mode: 'model',
      answer: 'You have 2 obligations. Data as of the freshness view.',
      evidence: [{ label: 'Obligations', view: 'obligations', rowIds: [OBLIGATION_ONE, OBLIGATION_TWO], sourceRefs: [] }],
      dataAsOf: '2030-06-01T08:00:00.000Z',
      toolCalls: [{ tool: 'run_sql', outcome: 'success', rows: 2 }],
      usage: { inputTokens: 120, outputTokens: 80 },
    });
    expect(capture.byOperation('ai.investigation')).toEqual([
      expect.objectContaining({
        mode: 'model',
        model: 'test-model',
        outcome: 'answered',
        toolCalls: 1,
        inputTokens: 120,
        outputTokens: 80,
      }),
    ]);
    expect(response.body.evidence).toHaveLength(1);
    expect(capture.byOperation('ai.evidence')).toEqual([expect.objectContaining({ droppedEvidence: 2 })]);
    expect(capture.raw()).not.toContain(API_KEY);
  });

  it('enforces the published model, proposal and tool permissions', async () => {
    const policy = { enabled: true, model: 'selected-model', prompt: 'Use plain language', skills: [], tools: ['list_views' as const] };
    behavior = async () => {
      return { finalResponse: JSON.stringify({ answer: 'OK', evidence: [] }), usage: null };
    };
    const response = await harness.ask('manager.one@example.test', 'manager', 'Remind who has a course due by Friday', policy);
    expect(response.status).toBe(200);
    expect(response.body.proposal).toBeUndefined();
    expect(response.body.dataAsOf).toBeNull();
    expect(factoryCalls.at(-1)?.threadOptions.model).toBe('selected-model');
    expect(factoryCalls.at(-1)?.options.config?.mcp_servers).toMatchObject({ lighthouse: { enabled_tools: ['list_views'] } });

    const store = app.get(McpSessionStore);
    const opened = store.open(person('manager.one@example.test', 'manager'), 'restricted', policy);
    const client = new Client({ name: 'policy-test', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), {
        requestInit: { headers: { Authorization: `Bearer ${opened.bearer}` } },
      }));
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['list_views']);
    } finally {
      await client.close();
      store.close(opened.session);
    }
  });

  it('gives the agent only PATH, HOME and the OpenAI credential and an isolated workspace', async () => {
    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');

    const [call] = factoryCalls;
    const env = call?.options.env ?? {};
    expect(Object.keys(env).sort()).toEqual(['HOME', MCP_BEARER_ENV_VAR, 'PATH']);
    expect(env.HOME).not.toBe(process.env.HOME);
    expect(JSON.stringify(call?.options)).not.toContain(DATABASE_SECRET);
    expect(call?.options.apiKey).toBe(API_KEY);
    expect(call?.threadOptions).toMatchObject({
      model: 'test-model',
      sandboxMode: 'read-only',
      approvalPolicy: 'never',
      networkAccessEnabled: false,
      webSearchMode: 'disabled',
      skipGitRepoCheck: true,
    });
    const [workspace] = workingDirectoriesSeen;
    expect(workspace?.entries).toEqual([]);
    expect(existsSync(String(workspace?.path))).toBe(false);
    expect(existsSync(String(env.HOME))).toBe(false);
  });

  it('uses the local Codex session with an isolated workspace and no API key', async () => {
    behavior = async () => ({ finalResponse: JSON.stringify({ answer: 'ok', evidence: [] }), usage: null });
    const local = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { auth: { codexHome: '/test/codex' }, codexFactory: fakeFactory },
    );
    try {
      const response = await local.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
      expect(response.status).toBe(200);
      expect(response.body.mode).toBe('model');
      const options = factoryCalls[0]?.options;
      expect(options?.codexPathOverride).toMatch(/scripts\/local-chatgpt$/);
      expect(options?.apiKey).toBeUndefined();
      expect(options?.env?.CODEX_HOME).toBe('/test/codex');
      expect(Object.keys(options?.env ?? {}).sort()).toEqual(['CODEX_HOME', 'HOME', MCP_BEARER_ENV_VAR, 'PATH']);
      expect(existsSync(String(options?.env?.HOME))).toBe(false);
    } finally {
      await local.close();
    }
  });

  it('accepts the MCP bearer only for its own session and only while it lasts', async () => {
    const sessions = app.get(McpSessionStore);
    const alice = sessions.open(person('report.a@example.test', 'employee'), 'investigation-a');
    const manager = sessions.open(person('manager.two@example.test', 'manager'), 'investigation-b');
    const count = "select count(*) as total from analytics.obligations where state = 'COMPLETED'";

    const aliceRows = await callTool(mcpUrl, alice.bearer, count);
    const managerRows = await callTool(mcpUrl, manager.bearer, count);
    sessions.close(alice.session);
    const afterClose = await request(mcpUrl.replace('/internal/mcp', '')).post('/internal/mcp').set('Authorization', `Bearer ${alice.bearer}`).send({});
    const unknown = await request(mcpUrl.replace('/internal/mcp', '')).post('/internal/mcp').set('Authorization', 'Bearer made-up').send({});
    const anonymous = await request(mcpUrl.replace('/internal/mcp', '')).post('/internal/mcp').send({});

    expect(aliceRows).toMatchObject({ rows: [{ total: '0' }] });
    expect(managerRows).toMatchObject({ rows: [{ total: '1' }] });
    expect([afterClose.status, unknown.status, anonymous.status]).toEqual([401, 401, 401]);
    sessions.close(manager.session);
  });

  it('closes the MCP session when the investigation ends', async () => {
    let bearer = '';
    behavior = async (received) => {
      bearer = received;
      return { finalResponse: JSON.stringify({ answer: 'ok', evidence: [] }), usage: null };
    };

    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
    const afterwards = await request(mcpUrl.replace('/internal/mcp', '')).post('/internal/mcp').set('Authorization', `Bearer ${bearer}`).send({});

    expect(afterwards.status).toBe(401);
  });

  it('stops the agent at the tool call budget', async () => {
    behavior = async (bearer) => {
      for (let call = 0; call < 14; call += 1) {
        await callTool(mcpUrl, bearer, 'select 1 as one');
      }
      return { finalResponse: JSON.stringify({ answer: 'done', evidence: [] }), usage: null };
    };

    const response = await harness.ask('report.a@example.test', 'employee', 'Keep querying');

    expect(response.body.toolCalls).toHaveLength(14);
    const outcomes = response.body.toolCalls.map((call: { outcome: string }) => call.outcome);
    expect(outcomes.filter((outcome: string) => outcome === 'success')).toHaveLength(12);
    expect(outcomes.filter((outcome: string) => outcome === 'rejected')).toHaveLength(2);
  });

  it('refuses an answer that exceeds the output token budget', async () => {
    behavior = async () => ({ finalResponse: '{}', usage: { input_tokens: 10, output_tokens: 501 } });

    const response = await harness.ask('report.a@example.test', 'employee', 'Write a very long answer');

    expect(response.status).toBe(200);
    expect(response.body.evidence).toEqual([]);
    expect(response.body.usage).toEqual({ inputTokens: 10, outputTokens: 501 });
    expect(capture.byOperation('ai.investigation')[0]).toMatchObject({ outcome: 'refused', outputTokens: 501 });
  });

  it('adds an action proposal built from scoped tool results to a model answer', async () => {
    const response = await harness.ask('manager.one@example.test', 'manager', 'Remind who has a course due by Friday');

    expect(response.body.proposal).toMatchObject({
      type: 'REMINDER',
      recipients: [{ displayName: 'Report A' }, { displayName: 'Report B' }],
    });
  });

  it('returns up to three trimmed follow-up questions without the question just asked', async () => {
    behavior = async () => ({
      finalResponse: JSON.stringify({
        answer: 'ok',
        evidence: [],
        followUps: ['  Which of them are free? ', 'How many obligations do I have?', '', 'Which of them are free?', 'Who recommended C00221?', 'When is CA due?', 'Extra one'],
      }),
      usage: null,
    });
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
    expect(response.status).toBe(200);
    expect(response.body.followUps).toEqual(['Which of them are free?', 'Who recommended C00221?', 'When is CA due?']);
  });

  it('omits follow-up questions when the model gives none', async () => {
    behavior = async () => ({ finalResponse: JSON.stringify({ answer: 'ok', evidence: [], followUps: [] }), usage: null });
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
    expect(response.body).not.toHaveProperty('followUps');
  });

  it('answers 502 and logs failed when the model output is not the required JSON', async () => {
    behavior = async () => ({ finalResponse: 'not json', usage: null });

    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');

    expect(response.status).toBe(502);
    expect(capture.byOperation('ai.investigation')).toEqual([
      expect.objectContaining({ outcome: 'failed', mode: 'model', errorClass: 'ModelOutputError' }),
    ]);
  });

  it('answers 504 and logs timeout when the agent exceeds the time limit', async () => {
    const timedHarness = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { auth: { apiKey: API_KEY }, codexFactory: fakeFactory, limits: { timeoutMs: 50 } },
    );
    behavior = () => new Promise(() => undefined);

    const response = await timedHarness.ask('report.a@example.test', 'employee', 'Take forever');
    await timedHarness.close();

    expect(response.status).toBe(504);
    expect(capture.byOperation('ai.investigation')).toEqual([
      expect.objectContaining({ outcome: 'timeout', mode: 'model' }),
    ]);
  });

  it('ends the stream with an error event carrying 504 when the agent exceeds the time limit', async () => {
    const timedHarness = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { auth: { apiKey: API_KEY }, codexFactory: fakeFactory, limits: { timeoutMs: 50 } },
    );
    behavior = () => new Promise(() => undefined);

    const response = await timedHarness.askStream('report.a@example.test', 'employee', 'Take forever');
    await timedHarness.close();

    expect(response.status).toBe(200);
    expect(String(response.body).trim().split('\n').map((line) => JSON.parse(line))).toEqual([{ type: 'error', status: 504 }]);
  });

  it('fails closed with 429 when Redis is unavailable in model mode', async () => {
    const brokenHarness = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      { client: { eval: async () => { throw new Error('down'); } } } as never,
      { auth: { apiKey: API_KEY }, codexFactory: fakeFactory },
    );

    const response = await brokenHarness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
    await brokenHarness.close();

    expect(response.status).toBe(429);
    expect(factoryCalls).toEqual([]);
  });

  it('releases the slot after a timeout so a new investigation is admitted', async () => {
    const timedHarness = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { auth: { apiKey: API_KEY }, codexFactory: fakeFactory, limits: { timeoutMs: 50 } },
    );
    behavior = () => new Promise(() => undefined);
    const timedOut = await timedHarness.ask('report.a@example.test', 'employee', 'Take forever');
    behavior = async () => ({ finalResponse: JSON.stringify({ answer: 'ok', evidence: [] }), usage: null });

    const next = await timedHarness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
    await timedHarness.close();

    expect([timedOut.status, next.status]).toEqual([504, 200]);
  });

  it('releases the slot after a failure so a new investigation is admitted', async () => {
    const quick = behavior;
    behavior = async () => ({ finalResponse: 'not json', usage: null });
    const failed = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
    behavior = quick;

    const next = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');

    expect([failed.status, next.status]).toEqual([502, 200]);
  });

  it('applies the global running limit through the service', async () => {
    const limited = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { auth: { apiKey: API_KEY }, codexFactory: fakeFactory, limits: { globalMaxRunning: 1 } },
    );
    let release: () => void = () => undefined;
    behavior = () =>
      new Promise((resolve) => {
        release = () => resolve({ finalResponse: JSON.stringify({ answer: 'ok', evidence: [] }), usage: null });
      });
    const first = limited.ask('report.a@example.test', 'employee', 'How many obligations do I have?');
    await vi.waitFor(() => expect(factoryCalls).toHaveLength(1));

    const second = await limited.ask('manager.two@example.test', 'manager', 'How many obligations do I have?');
    release();
    const firstDone = await first;
    await limited.close();

    expect([second.status, firstDone.status]).toEqual([429, 200]);
    expect(factoryCalls).toHaveLength(1);
  });

  it('expires the MCP session after its time to live', async () => {
    const sessions = app.get(McpSessionStore);
    const opened = sessions.open(person('report.a@example.test', 'employee'), 'investigation-ttl');
    const base = mcpUrl.replace('/internal/mcp', '');

    const before = await request(base).post('/internal/mcp').set('Authorization', `Bearer ${opened.bearer}`).send({});
    harness.clock.advanceSeconds(301);
    const after = await request(base).post('/internal/mcp').set('Authorization', `Bearer ${opened.bearer}`).send({});
    harness.clock.advanceSeconds(-301);
    sessions.close(opened.session);

    expect(before.status).not.toBe(401);
    expect(after.status).toBe(401);
  });

  it('still builds the proposal after the model used its whole tool budget', async () => {
    behavior = async (bearer) => {
      for (let call = 0; call < 12; call += 1) await callTool(mcpUrl, bearer, 'select 1 as one');
      return { finalResponse: JSON.stringify({ answer: 'done', evidence: [] }), usage: null };
    };

    const response = await harness.ask('manager.one@example.test', 'manager', 'Remind who has a course due by Friday');

    expect(response.status).toBe(200);
    expect(response.body.proposal).toMatchObject({ type: 'REMINDER' });
  });

  it('logs the model investigation without the question or the answer text', async () => {
    behavior = async () => ({
      finalResponse: JSON.stringify({ answer: 'Distinctive answer text', evidence: [] }),
      usage: null,
    });

    await harness.ask('report.a@example.test', 'employee', 'Distinctive question text');

    expect(capture.raw()).not.toContain('Distinctive question text');
    expect(capture.raw()).not.toContain('Distinctive answer text');
  });

  it('logs a failed investigation only once', async () => {
    behavior = async () => ({ finalResponse: 'not json', usage: null });

    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');

    expect(capture.lines().filter((line) => line.level === 'error')).toHaveLength(1);
  });
});
