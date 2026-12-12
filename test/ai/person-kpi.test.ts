import { describe, expect, it } from 'vitest';
import type { DataFreshness } from '../../src/ai/data-freshness.js';
import { DeterministicAnswerer } from '../../src/ai/deterministic/deterministic-answerer.js';
import { queries } from '../../src/ai/deterministic/queries.js';
import { detectIntent } from '../../src/ai/deterministic/intent-detector.js';
import type { AnswerContext } from '../../src/ai/investigation.types.js';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import type { ComplianceClient } from '../../src/mcp/compliance-client.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import type { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { LearningResult } from '../../src/mcp/learning-client.js';
import { PersonKpiTools } from '../../src/mcp/person-kpi-tools.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role } from '../../src/platform/auth/user-context.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';

const TOKEN = 'user-token';
const SCENARIO = '00000000-0000-0000-0000-000000000002';
const ANA = '00000000-0000-0000-0000-00000000a001';
const BOB = '00000000-0000-0000-0000-00000000b001';
const TINA = '00000000-0000-0000-0000-00000000c001';
const NOW = new Date('2030-05-20T09:00:00Z');

const PEOPLE = [
  { id: ANA, person_id: ANA, display_name: 'Ana Silva', source_ref: `compliance:person:${ANA}` },
  { id: BOB, person_id: BOB, display_name: 'Bob Stone', source_ref: `compliance:person:${BOB}` },
  { id: TINA, person_id: TINA, display_name: 'Tina Turner', source_ref: `compliance:person:${TINA}` },
  { id: '00000000-0000-0000-0000-00000000a002', person_id: '00000000-0000-0000-0000-00000000a002', display_name: 'Ana Costa', source_ref: 'compliance:person:a002' },
  { id: '00000000-0000-0000-0000-00000000d001', person_id: '00000000-0000-0000-0000-00000000d001', display_name: 'José Álvares', source_ref: 'compliance:person:d001' },
];

function scope(values: Record<string, number | null>, missingHours: number, status: number[], counts: number[], rate: number | null) {
  const card = (key: string, value: number | null, rows: { label: string; value: number }[] = []) => ({ key, kpi: key, unit: 'x', value, rows });
  return {
    headline: { rate, compliant: counts[0], atRisk: counts[1], nonCompliant: counts[2] },
    status: { completed: status[0], inProgress: status[1], notStarted: status[2], missingHours },
    kpis: [
      card('hours', values.hours ?? null, [{ label: 'Records with missing hours', value: missingHours }]),
      card('avg', values.avg ?? null),
      card('part', values.part ?? null),
      card('dist', values.dist ?? null),
      card('status', values.status ?? null),
      card('comp', rate),
    ],
  };
}

const DASHBOARD: Record<string, unknown> = {
  [ANA]: scope({ hours: 2.5, avg: 2.5, part: 1, dist: 1, status: 1 }, 0, [1, 0, 0], [1, 0, 0], 100),
  [BOB]: scope({ hours: 1.5, avg: 1.5, part: 3, dist: 2, status: 3 }, 0, [2, 1, 0], [0, 1, 0], 0),
  '00000000-0000-0000-0000-00000000d001': scope({ hours: 4, avg: 4, part: 2, dist: 2, status: 2 }, 0, [2, 0, 0], [1, 0, 0], 100),
  [TINA]: scope({ hours: 0, avg: 0, part: 1, dist: 1, status: 1 }, 1, [0, 1, 0], [0, 0, 0], null),
};

let paths: string[];
let tokens: string[];
let compliance: Pick<ComplianceClient, 'configured' | 'get'>;

function respondWithDashboard(path: string, token: string): LearningResult {
  paths.push(path);
  tokens.push(token);
  const personId = new URL(path, 'http://compliance.test').searchParams.get('personId') ?? '';
  return { outcome: 'success', status: 200, body: { done: true }, data: { scopes: { [`person-${personId}`]: DASHBOARD[personId] } } };
}

function answerer(): DeterministicAnswerer {
  paths = [];
  tokens = [];
  compliance = { configured: true, get: async (path, token) => respondWithDashboard(path, token) };
  const tools = {
    runSql: async (_session: unknown, sql: string) => {
      const name = /like '%(.*)%'/.exec(sql)?.[1] ?? '';
      const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      return { outcome: 'success', payload: { rows: PEOPLE.filter((row) => plain(row.display_name).includes(name)) }, count: 0 };
    },
  } as unknown as InvestigationTools;
  const freshness = { read: async () => '2030-06-01T08:00:00.000Z' } as unknown as DataFreshness;
  const personKpis = new PersonKpiTools(compliance as ComplianceClient, new LogCapture().logger);
  return new DeterministicAnswerer(tools, freshness, { now: () => NOW }, personKpis);
}

function policy(tools: string[]): RolePolicy {
  return { enabled: true, skills: [], model: 'deterministic', prompt: '', tools: tools as RolePolicy['tools'], sections: TEST_SECTIONS };
}

function contextFor(role: Role, question: string, options: { scenarioId?: string; tools?: string[] } = {}): AnswerContext {
  const user = { subject: 's', username: 'u', email: 'person@example.test', role, ...(options.scenarioId ? { scenarioId: options.scenarioId } : {}) };
  const session = new InvestigationSession('i', user, Number.MAX_SAFE_INTEGER, 12, policy(options.tools ?? ['run_sql', 'get_person_kpis']), TOKEN);
  return { question, history: [], session, bearer: 'b', signal: new AbortController().signal, actionTools: [] };
}

describe('person KPI intent', () => {
  it.each([
    ['KPI hours of Ana Silva', 'hours', 'ana silva'],
    ['What is the KPI average hours for Ana Silva?', 'avg', 'ana silva'],
    ['KPI horas de José Álvares', 'hours', 'jose alvares'],
    ['KPI média de horas da Ana Silva', 'avg', 'ana silva'],
    ['KPI participations of Bob Stone', 'part', 'bob stone'],
    ['KPI cursos distintos de Bob Stone', 'dist', 'bob stone'],
    ['KPI status counts of Bob Stone', 'status', 'bob stone'],
    ['KPI taxa de conformidade da Ana Silva', 'comp', 'ana silva'],
  ])('reads "%s" for Training', (question, metric, personName) => {
    expect(detectIntent('training', question, NOW)).toEqual({ name: 'PERSON_KPI', metric, personName });
  });

  it('is not an intent of the other roles', () => {
    for (const role of ['employee', 'manager', 'finance'] as const) {
      expect(detectIntent(role, 'KPI hours of Ana Silva', NOW)?.name).not.toBe('PERSON_KPI');
    }
  });
});

describe('person KPI answers', () => {
  it('answers each metric of two people with the dashboard values in English', async () => {
    const subject = answerer();
    const ask = async (question: string) => (await subject.answer(contextFor('training', question))).answer;

    expect(await ask('KPI hours of Ana Silva')).toContain('Total training hours of Ana Silva: 2.5 h');
    expect(await ask('KPI average hours of Ana Silva')).toContain('Average training hours of Ana Silva: 2.5 h');
    expect(await ask('KPI participations of Ana Silva')).toContain('Individual participations of Ana Silva: 1');
    expect(await ask('KPI distinct courses of Ana Silva')).toContain('Distinct courses of Ana Silva: 1');
    expect(await ask('KPI status counts of Ana Silva')).toContain('Training status of Ana Silva: Completed 1, In Progress 0, Not Started 0, missing hours 0');
    expect(await ask('KPI compliance rate of Ana Silva')).toContain('Compliance rate of Ana Silva: 100%\nCompliant 1, At Risk 0, Non-Compliant 0');

    expect(await ask('KPI hours of Bob Stone')).toContain('Total training hours of Bob Stone: 1.5 h');
    expect(await ask('KPI participations of Bob Stone')).toContain('Individual participations of Bob Stone: 3');
    expect(await ask('KPI distinct courses of Bob Stone')).toContain('Distinct courses of Bob Stone: 2');
    expect(await ask('KPI status counts of Bob Stone')).toContain('Completed 2, In Progress 1, Not Started 0, missing hours 0');
    expect(await ask('KPI compliance rate of Bob Stone')).toContain('Compliance rate of Bob Stone: 0%\nCompliant 0, At Risk 1, Non-Compliant 0');
  });

  it('answers in Portuguese with the same values', async () => {
    const subject = answerer();

    const hours = await subject.answer(contextFor('training', 'KPI horas de Ana Silva'));
    const rate = await subject.answer(contextFor('training', 'KPI taxa de conformidade de Bob Stone'));

    expect(hours.answer).toContain('Horas totais de treinamento de Ana Silva: 2.5 h');
    expect(rate.answer).toContain('Taxa de conformidade de Bob Stone: 0%\nConforme 0, Em risco 1, Não conforme 0');
    expect(hours.evidence).toEqual([{ label: 'KPIs da pessoa', view: 'people', rowIds: [ANA], sourceRefs: [`compliance:person:${ANA}`] }]);
  });

  it('keeps N/A and the missing hours indication', async () => {
    const subject = answerer();

    const hours = await subject.answer(contextFor('training', 'KPI hours of Tina Turner'));
    const rate = await subject.answer(contextFor('training', 'KPI compliance rate of Tina Turner'));
    const portuguese = await subject.answer(contextFor('training', 'KPI horas de Tina Turner'));

    expect(hours.answer).toContain('Total training hours of Tina Turner: 0 h\n1 records have missing hours and are not counted in the hours.');
    expect(portuguese.answer).toContain('1 registros estão sem horas e não contam nas horas.');
    expect(rate.answer).toContain('Compliance rate of Tina Turner: N/A');
  });

  it('asks to be specific when the name is ambiguous and answers none for an unknown name', async () => {
    const subject = answerer();

    const ambiguous = await subject.answer(contextFor('training', 'KPI hours of Ana'));
    const unknown = await subject.answer(contextFor('training', 'KPI hours of Zed Nobody'));
    const accented = await subject.answer(contextFor('training', 'KPI hours of jose alvares'));

    expect(ambiguous.answer).toContain('Please be more specific: Ana Silva; Ana Costa.');
    expect(unknown.answer).toContain('I found no person named "zed nobody".');
    expect(accented.answer).toContain('Total training hours of José Álvares: 4 h');
    expect(paths).toHaveLength(1);
  });

  it('forwards the selected scenario and the user token', async () => {
    const subject = answerer();

    await subject.answer(contextFor('training', 'KPI hours of Ana Silva', { scenarioId: SCENARIO }));
    await subject.answer(contextFor('training', 'KPI hours of Ana Silva'));

    expect(paths).toEqual([
      `/api/compliance/dashboard?personId=${ANA}&scenarioId=${SCENARIO}`,
      `/api/compliance/dashboard?personId=${ANA}`,
    ]);
    expect(tokens).toEqual([TOKEN, TOKEN]);
  });

  it('refuses the other roles without calling compliance', async () => {
    const subject = answerer();

    for (const role of ['employee', 'manager', 'finance'] as const) {
      const answer = await subject.answer(contextFor(role, 'KPI hours of Ana Silva'));
      expect(answer.refused).toBe(true);
    }
    expect(paths).toEqual([]);
  });

  it('refuses when the policy does not offer the tool', async () => {
    const subject = answerer();

    const answer = await subject.answer(contextFor('training', 'KPI hours of Ana Silva', { tools: ['run_sql'] }));

    expect(answer.refused).toBe(true);
    expect(paths).toEqual([]);
  });
});

describe('person lookup query', () => {
  it('passes the SQL guard', () => {
    expect(new SqlGuard().validate(queries.peopleByName("jose d'alvares")).valid).toBe(true);
  });
});

describe('PersonKpiTools', () => {
  it('rejects a role other than Training and an unconfigured compliance service', async () => {
    answerer();
    const logger = new LogCapture().logger;
    const manager = contextFor('manager', 'q').session;
    const training = contextFor('training', 'q').session;

    const refused = await new PersonKpiTools(compliance as ComplianceClient, logger).personKpis(manager, { personId: ANA });
    const unconfigured = await new PersonKpiTools({ configured: false, get: compliance.get } as unknown as ComplianceClient, logger).personKpis(training, { personId: ANA });

    expect(refused).toEqual({ outcome: 'rejected', payload: { error: 'Tool disabled for this profile' }, count: 0 });
    expect(unconfigured.outcome).toBe('rejected');
    expect(paths).toEqual([]);
  });

  it('forwards the reporting period and reports a compliance refusal without its body', async () => {
    answerer();
    const logger = new LogCapture().logger;
    const session = contextFor('training', 'q').session;
    const tools = new PersonKpiTools(compliance as ComplianceClient, logger);

    const success = await tools.personKpis(session, { personId: ANA, from: '2030-01-01', to: '2030-03-31' });
    const refusing = new PersonKpiTools({ configured: true, get: async () => ({ outcome: 'rejected', status: 404, body: { title: 'Not Found' } }) } as unknown as ComplianceClient, logger);
    const missing = await refusing.personKpis(contextFor('training', 'q').session, { personId: ANA });

    expect(paths).toEqual([`/api/compliance/dashboard?personId=${ANA}&from=2030-01-01&to=2030-03-31`]);
    expect(success).toEqual({ outcome: 'success', payload: DASHBOARD[ANA], count: 1 });
    expect(missing).toEqual({ outcome: 'rejected', payload: { error: 'Compliance refused the request', status: 404, title: 'Not Found' }, count: 0 });
  });
});
