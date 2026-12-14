import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { INestApplication } from '@nestjs/common';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Usage } from '@openai/codex-sdk';
import type { CodexFactory } from '../../src/ai/codex-agent-runner.js';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import { MCP_BEARER_ENV_VAR } from '../../src/ai/codex-thread-config.js';
import { ViewCatalogPrompt } from '../../src/ai/prompts/view-catalog-prompt.js';
import { DomainVocabulary } from '../../src/mcp/domain-vocabulary.js';
import { ComplianceClient } from '../../src/mcp/compliance-client.js';
import { McpSessionStore } from '../../src/mcp/mcp-session-store.js';
import type { UserContext } from '../../src/platform/auth/user-context.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { InvestigationHarness } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS, testSections } from '../support/prompt-sections.js';
import { RedisFixture } from '../support/redis-container.js';
import request from 'supertest';

const API_KEY = 'sk-synthetic-test-key';
const DATABASE_SECRET = 'synthetic-database-secret';
const OBLIGATION_ONE = '00000000-0000-0000-0000-00000000b001';
const OBLIGATION_TWO = '00000000-0000-0000-0000-00000000b002';
const READ_TOOLS: RolePolicy['tools'] = ['list_views', 'describe_view', 'run_sql', 'get_evidence'];
const ALL_SKILLS: RolePolicy['skills'] = ['REMINDER', 'ACCEPT_RECOMMENDATIONS', 'CERTIFICATION_REVIEW', 'PAID_REQUEST_REVIEW', 'REQUEST_DECISIONS'];
const MODEL_POLICY: RolePolicy = { enabled: true, model: 'default', prompt: '', skills: ALL_SKILLS, tools: READ_TOOLS, sections: TEST_SECTIONS };
const AUTO_POLICY: RolePolicy = { ...MODEL_POLICY, model: 'auto', skills: [] };

function person(email: string, role: UserContext['role']): UserContext {
  return { subject: `subject-${email}`, username: email, email, role };
}

function bearerOf(options: Parameters<CodexFactory>[0]): string {
  return options.env?.[MCP_BEARER_ENV_VAR] ?? '';
}

async function callTool(url: string, bearer: string, sql: string): Promise<unknown> {
  return callNamedTool(url, bearer, 'run_sql', { sql });
}

async function callNamedTool(url: string, bearer: string, name: string, args: Record<string, unknown>): Promise<unknown> {
  const client = new Client({ name: 'fake-codex', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
    }),
  );
  try {
    const result = await client.callTool({ name, arguments: args });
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
  let prompts: string[];
  let signal: AbortSignal | undefined;
  let behavior: (bearer: string) => Promise<{ finalResponse: string; usage: Partial<Usage> & { input_tokens: number; output_tokens: number } | null }>;
  let workingDirectoriesSeen: { path: string; entries: string[] }[];

  const fakeFactory: CodexFactory = (options) => ({
    startThread: (threadOptions = {}) => {
      factoryCalls.push({ options, threadOptions: threadOptions as Record<string, unknown> });
      return {
        run: async (input, turnOptions) => {
          signal = turnOptions?.signal;
          prompts.push(String(input));
          const directory = String(threadOptions.workingDirectory);
          workingDirectoriesSeen.push({ path: directory, entries: readdirSync(directory) });
          const turn = await behavior(bearerOf(options));
          return {
            finalResponse: turn.finalResponse,
            usage: turn.usage === null ? null : { cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_output_tokens: 0, ...turn.usage },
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
    prompts = [];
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
        usage: { input_tokens: 120, cached_input_tokens: 64, output_tokens: 80, reasoning_output_tokens: 24 },
      };
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('generates speech and a full answer in one model call only for a spoken question', async () => {
    behavior = async () => ({
      finalResponse: JSON.stringify({ speech: 'Two overdue.', answer: 'Two overdue. Full details follow.', evidence: [] }),
      usage: null,
    });
    const policy = { ...MODEL_POLICY, skills: [] };
    const spoken = await request(app.getHttpServer())
      .post('/internal/ai/investigations')
      .set('Authorization', 'Bearer ' + await harness.tokens.serviceToken())
      .set('X-User-Authorization', 'Bearer ' + await harness.userToken('report.a@example.test', 'employee'))
      .send({ question: 'What is overdue?', policy, spoken: true });
    expect(spoken.status).toBe(200);
    expect(spoken.body).toMatchObject({ speech: 'Two overdue.', answer: 'Two overdue. Full details follow.' });
    expect(factoryCalls).toHaveLength(1);
    const typed = await harness.ask('report.a@example.test', 'employee', 'What is overdue?', policy);
    expect(typed.body).not.toHaveProperty('speech');
    expect(typed.body.answer).toBe(spoken.body.answer);
  });

  it('attaches only the IFCAM run confirmed by Compliance through the authenticated MCP tool', async () => {
    const compliance = app.get(ComplianceClient);
    const run = {
      id: '550e8400-e29b-41d4-a716-446655440000', scenarioId: '00000000-0000-0000-0000-000000000001',
      status: 'COMPLETED', referenceDate: '2026-12-10', createdAt: '2026-12-14T12:00:00Z', kept: 5, added: 1,
      removed: 0, modifiedRecords: 2, fieldChanges: 3, exceptions: 0, quarantined: 0, changesByField: {}, causes: {},
    };
    vi.spyOn(compliance, 'configured', 'get').mockReturnValue(true);
    const post = vi.spyOn(compliance, 'post').mockResolvedValue({ outcome: 'success', status: 200, body: {}, data: run });
    vi.spyOn(compliance, 'get').mockResolvedValue({ outcome: 'success', status: 200, body: {}, data: { items: [run], totalPages: 1 } });
    behavior = async (bearer) => {
      const result = await callNamedTool(mcpUrl, bearer, 'run_ifcam_sync', {});
      expect(result).toMatchObject({ done: true, current: { id: run.id } });
      return { finalResponse: JSON.stringify({ answer: 'Completed', evidence: [], ifcamSync: { current: { id: 'invented' } } }), usage: null };
    };
    const response = await harness.ask('training.one@example.test', 'training', 'Execute an IFCAM sync now', {
      ...MODEL_POLICY, tools: ['get_ifcam_sync', 'run_ifcam_sync'], skills: [],
    });
    expect(response.status).toBe(200);
    expect(post).toHaveBeenCalledExactlyOnceWith('/api/compliance/ifcam/syncs', expect.any(String), { scenarioId: run.scenarioId });
    expect(response.body.ifcamSync).toMatchObject({ executed: true, current: run, previous: null, historyComplete: true });
  });

  it('lets the model select a scoped read with fast mode off and renders its verified rows', async () => {
    let result: unknown;
    let instructions = '';
    behavior = async (bearer) => {
      instructions = readFileSync(String(factoryCalls[0]?.options.config?.model_instructions_file), 'utf8');
      result = await callTool(mcpUrl, bearer, '@pending_requests');
      return {
        finalResponse: JSON.stringify({
          answer: 'Fila de Formação\n[[requests:t1:pt]]',
          evidence: [{ label: 'Fila', view: 'analytics.training_requests', rowIds: ['3', '6', '7', '1'], sourceRefs: [] }],
        }),
        usage: null,
      };
    };
    const response = await harness.ask('training.one@example.test', 'training', 'Mostra a fila.', { ...MODEL_POLICY, skills: [] });
    expect(response.status).toBe(200);
    expect(instructions).toContain('Rocky');
    expect(instructions).not.toContain('Mostra a fila');
    expect(existsSync(String(factoryCalls[0]?.options.config?.model_instructions_file))).toBe(false);
    expect(prompts[0]).not.toContain('Report C');
    expect(result).toMatchObject({
      view: 'training_requests', truncated: false, tableMarkers: expect.arrayContaining(['[[requests:t1:pt]]']),
      rows: [{ id: '3', total: '3', paid_count: '1', paid_already_completed_count: '0' }, { id: '6' }, { id: '7' }],
    });
    expect(response.body.answer).toContain('| 3 | Report C | ops | Privacy advanced | 80.00 EUR | 2030-05-03 |');
    expect(response.body.answer).not.toContain('[[requests:');
    expect(response.body.toolCalls).toEqual([expect.objectContaining({ tool: 'run_sql', outcome: 'success', rows: 3 })]);
    expect(response.body.evidence).toEqual([{
      label: 'Fila', view: 'training_requests', rowIds: ['3', '6', '7'],
      sourceRefs: ['learning:request:3', 'learning:request:6', 'learning:request:7'],
    }]);
    expect(capture.byOperation('ai.model')[0]).toMatchObject({
      promptMs: expect.any(Number), firstToolMs: expect.any(Number), durationMs: expect.any(Number), inputCharacters: prompts[0]?.length,
    });
    expect(capture.raw()).not.toContain('Report C');
  });

  it('rejects unauthorized and modified query names and keeps custom SQL available', async () => {
    const results: unknown[] = [];
    behavior = async (bearer) => {
      for (const sql of ['@pending_requests', '@my_obligations; select 1', 'select count(*) as total from analytics.obligations']) {
        results.push(await callTool(mcpUrl, bearer, sql));
      }
      return { finalResponse: JSON.stringify({ answer: 'Done', evidence: [] }), usage: null };
    };
    const response = await harness.ask('report.a@example.test', 'employee', 'Count my obligations.', MODEL_POLICY);
    expect(response.status).toBe(200);
    expect(results).toMatchObject([{ error: 'The SQL was refused' }, { error: 'The SQL was refused' }, { rows: [{ total: '2' }] }]);
    expect(response.body.toolCalls.map((call: { outcome: string }) => call.outcome)).toEqual(['rejected', 'rejected', 'success']);
  });

  it('skips both metadata reads for profiles with an empty catalogue section', async () => {
    const catalog = vi.spyOn(app.get(ViewCatalogPrompt), 'render');
    const vocabulary = vi.spyOn(app.get(DomainVocabulary), 'termsFor');
    const policy = { ...MODEL_POLICY, sections: testSections({ catalog: '  ' }) };
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations?', policy);
    expect(response.status).toBe(200);
    expect(catalog).not.toHaveBeenCalled();
    expect(vocabulary).not.toHaveBeenCalled();
  });

  it('returns the charts the model built through MCP where its answer places them', async () => {
    behavior = async (bearer) => {
      const built = (await callNamedTool(mcpUrl, bearer, 'build_chart', {
        sql: 'select state, count(*) as total from analytics.obligations group by 1 order by 1',
        type: 'column',
        title: 'Obligations by state',
        unit: 'count',
        fields: { category: 'state', value: 'total' },
      })) as { marker: string };
      return {
        finalResponse: JSON.stringify({ answer: `Your obligations by state. ${built.marker}`, evidence: [], followUps: [] }),
        usage: { input_tokens: 20, output_tokens: 10 },
      };
    };

    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', { ...MODEL_POLICY, tools: [...READ_TOOLS, 'build_chart'] });

    expect(response.status).toBe(200);
    expect(response.body.answer).toBe('Your obligations by state.\n[[chart:c1]]');
    const [chart, ...others] = response.body.charts as { rows: { state: string; total: number }[] }[];
    expect(others).toEqual([]);
    expect({ ...chart, rows: undefined }).toEqual({ id: 'c1', type: 'column', title: 'Obligations by state', unit: 'count', x: 'state', y: ['total'], truncated: false, rows: undefined });
    expect(chart?.rows.reduce((sum, row) => sum + row.total, 0)).toBe(2);
    expect(chart?.rows.every((row) => typeof row.state === 'string')).toBe(true);
  });

  it('returns the report charts the model built through MCP in one tool call where its answer places them', async () => {
    behavior = async (bearer) => {
      const built = (await callNamedTool(mcpUrl, bearer, 'build_report', { report: 'my_progress' })) as { charts: { marker: string }[]; skipped: string[] };
      return {
        finalResponse: JSON.stringify({ answer: `Your progress.\n${built.charts.map((chart) => chart.marker).join('\n')}`, evidence: [], followUps: [] }),
        usage: { input_tokens: 20, output_tokens: 10 },
      };
    };

    const response = await harness.ask('report.a@example.test', 'employee', 'Show my progress report', { ...MODEL_POLICY, tools: [...READ_TOOLS, 'build_chart', 'build_report'] });

    expect(response.status).toBe(200);
    expect(response.body.answer).toBe('Your progress.\n[[chart:c1]]\n[[chart:c2]]\n[[chart:c3]]\n[[chart:c4]]');
    const charts = response.body.charts as { id: string; title: string; rows: unknown[] }[];
    expect(charts.map(({ id, title }) => [id, title])).toEqual([
      ['c1', 'My training at a glance'],
      ['c2', 'My obligations by state'],
      ['c3', 'My open obligations by deadline month'],
      ['c4', 'My training hours by platform'],
    ]);
    expect(charts[0]?.rows).toEqual([
      { label: 'Obligations', value: 2 },
      { label: 'Completed', value: 0 },
      { label: 'At Risk', value: 1 },
      { label: 'Non-Compliant', value: 1 },
    ]);
    expect((response.body.toolCalls as { tool: string; outcome: string; rows: number }[]).filter((call) => call.tool === 'build_report')).toEqual([
      expect.objectContaining({ tool: 'build_report', outcome: 'success', rows: 8 }),
    ]);
  });

  it('runs the model through the MCP session of the person and reports usage', async () => {
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      mode: 'model',
      answer: 'You have 2 obligations. Data as of the freshness view.',
      evidence: [{ label: 'Obligations', view: 'obligations', rowIds: [OBLIGATION_ONE, OBLIGATION_TWO], sourceRefs: [] }],
      dataAsOf: '2030-06-01T08:00:00.000Z',
      toolCalls: [{ tool: 'run_sql', outcome: 'success', rows: 2 }],
      usage: { inputTokens: 120, cachedInputTokens: 64, outputTokens: 80, reasoningOutputTokens: 24 },
    });
    expect(response.body).not.toHaveProperty('route');
    expect(capture.byOperation('ai.investigation')).toEqual([
      expect.objectContaining({
        mode: 'model',
        model: 'test-model',
        outcome: 'answered',
        toolCalls: 1,
        inputTokens: 120,
        cachedInputTokens: 64,
        outputTokens: 80,
        reasoningOutputTokens: 24,
      }),
    ]);
    expect(capture.byOperation('ai.investigation')[0]).not.toHaveProperty('tier');
    expect(capture.byOperation('ai.investigation')[0]).not.toHaveProperty('effort');
    expect(response.body.evidence).toHaveLength(1);
    expect(capture.byOperation('ai.evidence')).toEqual([expect.objectContaining({ droppedEvidence: 2 })]);
    expect(capture.raw()).not.toContain(API_KEY);
  });

  it('runs a light question in auto mode on the light route with its reasoning effort', async () => {
    const response = await harness.ask('report.a@example.test', 'employee', 'How many courses do I have?', AUTO_POLICY);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      mode: 'model',
      route: { tier: 'light', model: 'test-light', effort: 'low', reasons: ['short_fact'] },
      usage: { inputTokens: 120, cachedInputTokens: 64, outputTokens: 80, reasoningOutputTokens: 24 },
    });
    expect(factoryCalls).toHaveLength(1);
    expect(factoryCalls[0]?.threadOptions).toMatchObject({ model: 'test-light', modelReasoningEffort: 'low' });
    expect(capture.byOperation('ai.investigation')).toEqual([
      expect.objectContaining({
        mode: 'model',
        model: 'test-light',
        tier: 'light',
        effort: 'low',
        outcome: 'answered',
        inputTokens: 120,
        cachedInputTokens: 64,
        outputTokens: 80,
        reasoningOutputTokens: 24,
      }),
    ]);
  });

  it.each([
    ['How many courses per business unit?', 'standard', 'test-standard', 'medium'],
    ['Why is my compliance so low compared to last year?', 'deep', 'test-deep', 'high'],
  ] as const)('runs "%s" in auto mode on the %s route', async (question, tier, model, effort) => {
    const response = await harness.ask('report.a@example.test', 'employee', question, AUTO_POLICY);

    expect(response.body.route).toMatchObject({ tier, model, effort });
    expect(factoryCalls[0]?.threadOptions).toMatchObject({ model, modelReasoningEffort: effort });
  });

  it('sends a known question in auto mode to the model when model authentication exists', async () => {
    const response = await harness.ask('report.a@example.test', 'employee', 'Which of my courses are overdue?', AUTO_POLICY);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      mode: 'model',
      route: { tier: 'standard', model: 'test-standard', effort: 'medium', reasons: ['open_question'] },
    });
    expect(factoryCalls).toHaveLength(1);
    expect(factoryCalls[0]?.threadOptions).toMatchObject({ model: 'test-standard', modelReasoningEffort: 'medium' });
    const [log] = capture.byOperation('ai.investigation');
    expect(log).toMatchObject({ mode: 'model', tier: 'standard', model: 'test-standard', effort: 'medium', outcome: 'answered' });
  });

  it('gives the model the resolved sections of the request with the compact view catalog', async () => {
    const policy: RolePolicy = { ...AUTO_POLICY, model: 'selected-model', sections: testSections({ formatting: 'Distinctive formatting rule.', example: '' }) };

    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', policy);

    const [prompt] = prompts;
    expect(prompt).toContain('Identity for role employee.\n\nRules part.\n\nInvestigation part.\n\nCatalog part.\nanalytics.');
    expect(prompt).toMatch(/^analytics\.obligations: id \S+, /m);
    expect(prompt).toContain('Distinctive formatting rule.\n\nFollow-ups part.\n\nQuestion:');
    expect(prompt).not.toContain('Example part.');
    expect(prompt).not.toContain('Actions part');
  });

  it('refuses a model answer without a policy with 400 before calling the model', async () => {
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?');

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body.detail).toBe(
      'policy.sections is required and must contain exactly the keys identity, rules, actions, investigation, catalog, formatting, follow-ups, example, each a string of up to 8000 characters',
    );
    expect(factoryCalls).toEqual([]);
  });

  it('lists the views of the assistant topics in the catalog prompt of every role', async () => {
    const policy: RolePolicy = { ...AUTO_POLICY, model: 'selected-model' };

    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', policy);
    await harness.ask('manager.one@example.test', 'manager', 'How many obligations do my reports have?', policy);
    await harness.ask('training.one@example.test', 'training', 'How many obligations are there?', policy);

    for (const prompt of prompts.slice(-3)) {
      for (const view of ['compliance_run', 'personal_compliance', 'team_compliance', 'overdue_trainings', 'business_unit_compliance', 'ifcam_syncs']) {
        expect(prompt).toMatch(new RegExp(`^analytics\\.${view}: id \\S+, `, 'm'));
      }
    }
  });

  it('names the business units for Training and the course providers for every role so misspelled names can be matched', async () => {
    const policy: RolePolicy = { ...AUTO_POLICY, model: 'selected-model' };

    await harness.ask('training.one@example.test', 'training', 'Who in the business unit Opps is at risk?', policy);
    await harness.ask('report.a@example.test', 'employee', 'Which IFCM courses can I take?', policy);

    const [training, employee] = prompts.slice(-2);
    expect(training).toContain('Business unit names (business_unit_people.business_unit, business_unit_compliance.bu): finance, ops, training\nCourse providers (courses.provider): IFCAM\nThe question may misspell these names');
    expect(employee).not.toContain('Business unit names');
    expect(employee).toContain('Course providers (courses.provider): IFCAM\nThe question may misspell these names');
  });

  it('refuses a model route in auto mode without model authentication but still answers known questions', async () => {
    const unauthenticated = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { codexFactory: fakeFactory },
    );
    try {
      const routed = await unauthenticated.ask('report.a@example.test', 'employee', 'How many courses do I have?', AUTO_POLICY);
      const known = await unauthenticated.ask('report.a@example.test', 'employee', 'Which of my courses are overdue?', AUTO_POLICY);

      expect([routed.status, known.status]).toEqual([503, 200]);
      expect(known.body.route).toMatchObject({ tier: 'deterministic' });
      expect(factoryCalls).toEqual([]);
    } finally {
      await unauthenticated.close();
    }
  });

  it('enforces the published model, proposal and tool permissions', async () => {
    const policy = { enabled: true, model: 'selected-model', prompt: 'Use plain language', skills: [], tools: ['list_views' as const], sections: TEST_SECTIONS };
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
    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);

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
    expect(call?.threadOptions).not.toHaveProperty('modelReasoningEffort');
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
      const response = await local.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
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

    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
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

    const response = await harness.ask('report.a@example.test', 'employee', 'Keep querying', MODEL_POLICY);

    expect(response.body.toolCalls).toHaveLength(14);
    const outcomes = response.body.toolCalls.map((call: { outcome: string }) => call.outcome);
    expect(outcomes.filter((outcome: string) => outcome === 'success')).toHaveLength(12);
    expect(outcomes.filter((outcome: string) => outcome === 'rejected')).toHaveLength(2);
  });

  it('refuses an answer that exceeds the output token budget', async () => {
    behavior = async () => ({ finalResponse: '{}', usage: { input_tokens: 10, output_tokens: 501 } });

    const response = await harness.ask('report.a@example.test', 'employee', 'Write a very long answer', MODEL_POLICY);

    expect(response.status).toBe(200);
    expect(response.body.evidence).toEqual([]);
    expect(response.body.usage).toEqual({ inputTokens: 10, cachedInputTokens: 0, outputTokens: 501, reasoningOutputTokens: 0 });
    expect(capture.byOperation('ai.investigation')[0]).toMatchObject({ outcome: 'refused', outputTokens: 501 });
  });

  it('adds an action proposal built from scoped tool results to a model answer', async () => {
    const response = await harness.ask('manager.one@example.test', 'manager', 'Remind who has a course due by Friday', MODEL_POLICY);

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
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
    expect(response.status).toBe(200);
    expect(response.body.followUps).toEqual(['Which of them are free?', 'Who recommended C00221?', 'When is CA due?']);
  });

  it('omits follow-up questions when the model gives none', async () => {
    behavior = async () => ({ finalResponse: JSON.stringify({ answer: 'ok', evidence: [], followUps: [] }), usage: null });
    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
    expect(response.body).not.toHaveProperty('followUps');
  });

  it('answers 502 and logs failed when the model output is not the required JSON', async () => {
    behavior = async () => ({ finalResponse: 'not json', usage: null });

    const response = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);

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

    const response = await timedHarness.ask('report.a@example.test', 'employee', 'Take forever', MODEL_POLICY);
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

    const response = await timedHarness.askStream('report.a@example.test', 'employee', 'Take forever', MODEL_POLICY);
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

    const response = await brokenHarness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
    await brokenHarness.close();

    expect(response.status).toBe(429);
    expect(factoryCalls).toEqual([]);
  });

  it('aborts only the matching caller and releases the slot before confirming cancellation', async () => {
    const id = crypto.randomUUID();
    const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/internal/ai/investigations`;
    const headers = async (email: string) => ({
      Authorization: `Bearer ${await harness.tokens.serviceToken()}`,
      'X-User-Authorization': `Bearer ${await harness.userToken(email, 'employee')}`,
    });
    const owner = await headers('report.a@example.test');
    const cancel = (credentials: Record<string, string>) => fetch(`${url}/${id}/cancel`, { method: 'POST', headers: credentials });
    const quick = behavior;
    behavior = () => new Promise((resolve) => {
      signal?.addEventListener('abort', () => resolve({ finalResponse: '{}', usage: null }), { once: true });
    });
    const stream = await fetch(`${url}/stream`, {
      method: 'POST',
      headers: { ...owner, 'Content-Type': 'application/json', 'X-Correlation-Id': id },
      body: JSON.stringify({ question: 'Stop this question', policy: MODEL_POLICY }),
    });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    const first = signal;
    expect((await cancel(await headers('report.b@example.test'))).status).toBe(204);
    expect(first?.aborted).toBe(false);
    expect((await cancel(owner)).status).toBe(204);
    expect(first?.aborted).toBe(true);
    behavior = quick;
    const next = await harness.ask('report.a@example.test', 'employee', 'How many obligations?', MODEL_POLICY);
    expect(next.status).toBe(200);
    expect(JSON.parse(await stream.text())).toEqual({ type: 'cancelled' });
    expect(capture.byOperation('ai.investigation').map((entry) => entry.outcome)).toEqual(['cancelled', 'answered']);
    expect((await cancel(owner)).status).toBe(204);
  });

  it('releases the slot after a timeout so a new investigation is admitted', async () => {
    const timedHarness = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
      { auth: { apiKey: API_KEY }, codexFactory: fakeFactory, limits: { timeoutMs: 50 } },
    );
    behavior = () => new Promise(() => undefined);
    const timedOut = await timedHarness.ask('report.a@example.test', 'employee', 'Take forever', MODEL_POLICY);
    behavior = async () => ({ finalResponse: JSON.stringify({ answer: 'ok', evidence: [] }), usage: null });

    const next = await timedHarness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
    await timedHarness.close();

    expect([timedOut.status, next.status]).toEqual([504, 200]);
  });

  it('releases the slot after a failure so a new investigation is admitted', async () => {
    const quick = behavior;
    behavior = async () => ({ finalResponse: 'not json', usage: null });
    const failed = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
    behavior = quick;

    const next = await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);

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
    const first = limited.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);
    await vi.waitFor(() => expect(factoryCalls).toHaveLength(1));

    const second = await limited.ask('manager.two@example.test', 'manager', 'How many obligations do I have?', MODEL_POLICY);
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

    const response = await harness.ask('manager.one@example.test', 'manager', 'Remind who has a course due by Friday', MODEL_POLICY);

    expect(response.status).toBe(200);
    expect(response.body.proposal).toMatchObject({ type: 'REMINDER' });
  });

  it('logs the model investigation without the question or the answer text', async () => {
    behavior = async () => ({
      finalResponse: JSON.stringify({ answer: 'Distinctive answer text', evidence: [] }),
      usage: null,
    });

    await harness.ask('report.a@example.test', 'employee', 'Distinctive question text', MODEL_POLICY);

    expect(capture.raw()).not.toContain('Distinctive question text');
    expect(capture.raw()).not.toContain('Distinctive answer text');
  });

  it('logs a failed investigation only once', async () => {
    behavior = async () => ({ finalResponse: 'not json', usage: null });

    await harness.ask('report.a@example.test', 'employee', 'How many obligations do I have?', MODEL_POLICY);

    expect(capture.lines().filter((line) => line.level === 'error')).toHaveLength(1);
  });
});
