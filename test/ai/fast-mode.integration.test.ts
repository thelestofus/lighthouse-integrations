import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CodexFactory } from '../../src/ai/codex-agent-runner.js';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { InvestigationHarness } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';
import { RedisFixture } from '../support/redis-container.js';

const policy: RolePolicy = {
  enabled: true, model: 'default', prompt: '', skills: [], tools: ['run_sql', 'build_chart'], sections: TEST_SECTIONS,
};
const TRAINING = 'training.one@example.test';
const SIMULATION = '00000000-0000-0000-0000-000000000002';

describe('local fast mode with a real scoped database', () => {
  let database: FixtureDatabase;
  let redis: RedisFixture;
  let harness: InvestigationHarness;
  const capture = new LogCapture();
  const prompts: string[] = [];
  const factory: CodexFactory = () => ({
    startThread: () => ({
      run: async (prompt) => {
        prompts.push(prompt);
        return {
          finalResponse: JSON.stringify({
            answer: 'Model answer',
            evidence: [
              { label: 'Requests', view: 'training_requests', rowIds: ['3', '1'], sourceRefs: ['learning:request:3'] },
              { label: 'Unconfirmed', view: 'paid_requests_already_completed', rowIds: ['3'], sourceRefs: [] },
            ],
          }),
          usage: null,
        };
      },
    }),
  });

  beforeAll(async () => {
    database = await FixtureDatabase.startWithViews(['assistant-fixture.sql']);
    redis = await RedisFixture.start();
    harness = await InvestigationHarness.create(capture, database.mcpDatabase(capture.logger), await redis.connection(capture.logger), {
      fastMode: true, auth: { apiKey: 'synthetic' }, codexFactory: factory,
    });
  });

  beforeEach(async () => {
    await redis.flush();
    capture.reset();
    prompts.length = 0;
  });

  afterAll(async () => {
    await harness.close();
    await redis.stop();
    await database.stop();
  });

  it('keeps the model in charge and verifies ids against the primary view and current queue', async () => {
    const reply = await harness.ask(TRAINING, 'training', 'Quantos pedidos aguardam a Formação?', policy);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      mode: 'model', answer: 'Model answer',
      evidence: [{ label: 'Requests', view: 'training_requests', rowIds: ['3'], sourceRefs: ['learning:request:3'] }],
    });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('"request_date":"2030-05-03"');
    expect(prompts[0]).toContain('"paid_count":"1"');
    expect(prompts[0]).not.toContain('learning:request:1');
    expect(capture.byOperation('ai.investigation')[0]).toMatchObject({ fastMode: true, effort: 'low', toolCalls: 1 });
    expect(capture.raw()).not.toContain('Report C');
  });

  it('keeps employee and obligation rates distinct, scoped to the selected run', async () => {
    const question = 'Qual é a taxa de conformidade dos colaboradores da unidade ops?';
    await harness.ask(TRAINING, 'training', question, policy);
    await harness.ask(TRAINING, 'training', question, policy, SIMULATION);
    expect(prompts[0]).toContain('"employee_rate":"62.50"');
    expect(prompts[0]).toContain('"obligation_rate":"82.50"');
    expect(prompts[1]).not.toContain('Current session run_sql results');
    expect(prompts[1]).not.toContain('"employee_rate":"62.50"');
  });

  it('never shares live data between managers or employees and keeps auto routing on the model', async () => {
    const question = 'Quem da minha equipa tem mais formações em atraso?';
    await harness.ask('manager.three@example.test', 'manager', question, policy);
    await harness.ask('manager.one@example.test', 'manager', question, policy);
    const reply = await harness.ask('report.a@example.test', 'employee', 'Which of my trainings are overdue?', { ...policy, model: 'auto' });
    expect(prompts[0]).toContain('Report F');
    expect(prompts[0]).not.toContain('Report A');
    expect(prompts[1]).toContain('Report A');
    expect(prompts[1]).not.toContain('Report F');
    expect(prompts[2]).toContain('"state":"OVERDUE"');
    expect(prompts[2]).toContain('"state":"DUE_SOON"');
    expect(prompts[2]).not.toContain('Report F');
    expect(reply.body).toMatchObject({ mode: 'model', route: { model: 'test-standard', effort: 'low' } });
  });

  it('isolates personal certifications, due dates and manager totals', async () => {
    await harness.ask('report.a@example.test', 'employee', 'Which certifications do I have?', policy);
    await harness.ask('report.b@example.test', 'employee', 'Quais são minhas certificações?', policy);
    await harness.ask('report.a@example.test', 'employee', 'What is due soon?', policy);
    await harness.ask('manager.one@example.test', 'manager', 'Quantas pessoas não estão conformes?', policy);
    expect(prompts[0]).toContain('CERT-1');
    expect(prompts[0]).not.toContain('CERT-2');
    expect(prompts[1]).toContain('CERT-2');
    expect(prompts[1]).not.toContain('CERT-1');
    expect(prompts[2]).toContain('"state":"DUE_SOON"');
    expect(prompts[3]).toContain('"view":"team_compliance"');
    expect(prompts[3]).toContain('"employee_rate":"50.00"');
  });

  it('includes the completion check for paid requests in the Finance queue only', async () => {
    await harness.ask('finance.one@example.test', 'finance', 'Quais pedidos aguardam finanças?', policy);
    expect(prompts[0]).toContain('"paid_already_completed":true');
    expect(prompts[0]).toContain('"total_eur":"350.00"');
    expect(prompts[0]).not.toContain('learning:request:3');
  });

  it('only prepares pending certification data for a read, without any validation', async () => {
    const reply = await harness.ask(TRAINING, 'training', 'Which certifications are pending validation?', policy);
    expect(reply.body.toolCalls).toEqual([expect.objectContaining({ tool: 'run_sql', outcome: 'success' })]);
    expect(prompts[0]).toContain('"view":"certifications"');
    expect(prompts[0]).toContain('"compliance_once_validated"');
    expect(prompts[0]).not.toContain('learning:request:');
  });

  it.each([
    ['Approve all pending requests', 'default'],
    ['Quantos pedidos aguardam o gestor?', 'default'],
    ['What requests were approved?', 'default'],
    ['Quais cursos de Java gratuitos existem no catálogo?', 'default'],
    ['Only list the certifications at risk. Do not validate anything.', 'auto'],
    ['Which business units send the most requests? Show a chart.', 'default'],
    ['Compare the compliance rates and explain the trend.', 'auto'],
    ['Quantos pedidos aguardam a Formação?', 'selected-model'],
  ])('keeps the full path for %s', async (question, model) => {
    const reply = await harness.ask(TRAINING, 'training', question, { ...policy, model });
    expect(reply.body).toMatchObject({ mode: 'model', toolCalls: [], evidence: [] });
    expect(prompts[0]).not.toContain('Current session run_sql results');
    if (model === 'auto') expect(reply.body.route).toMatchObject({ tier: 'deep', effort: 'high' });
  });

  it('never preloads or confirms data with SQL disabled', async () => {
    const reply = await harness.ask(TRAINING, 'training', 'Quantos pedidos aguardam a Formação?', { ...policy, tools: [] });
    expect(reply.body).toMatchObject({ mode: 'model', toolCalls: [], evidence: [] });
    expect(prompts[0]).not.toContain('learning:request:');
    expect(capture.byOperation('mcp.sql')).toEqual([]);
  });
});
