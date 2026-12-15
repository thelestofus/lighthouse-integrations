import { describe, expect, it } from 'vitest';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import { routeQuestion, type RouteInput } from '../../src/ai/routing/question-router.js';
import type { Role } from '../../src/platform/auth/user-context.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';

const TODAY = new Date('2030-05-20T09:00:00Z');
const TURN = { question: 'Earlier question', answer: 'Earlier answer' };

function policy(overrides: Partial<RolePolicy> = {}): RolePolicy {
  return { enabled: true, skills: [], model: 'auto', prompt: '', tools: ['list_views', 'describe_view', 'run_sql', 'get_evidence'], sections: TEST_SECTIONS, ...overrides };
}

function route(role: Role, question: string, overrides: Partial<RouteInput> = {}) {
  return routeQuestion({
    question,
    history: [],
    user: { subject: 's', username: 'u', email: 'person@example.test', role },
    policy: policy(),
    actionTools: [],
    today: TODAY,
    modelAvailable: false,
    ...overrides,
  });
}

describe('routeQuestion', () => {
  it('sends a question the deterministic answerer knows to the deterministic tier when no model is available', () => {
    expect(route('employee', 'Which of my courses are overdue?')).toEqual({ tier: 'deterministic', reasons: ['known_intent'] });
    expect(route('training', 'Quais pedidos aguardam a formação?')).toEqual({ tier: 'deterministic', reasons: ['known_intent'] });
    expect(route('employee', 'List my recommended courses')).toEqual({ tier: 'deterministic', reasons: ['known_intent'] });
  });

  it('accepts a known question without a published policy', () => {
    expect(route('employee', 'Which of my courses are overdue?', { policy: undefined }).tier).toBe('deterministic');
  });

  it('keeps a known question deterministic even after a long conversation', () => {
    const history = Array.from({ length: 5 }, () => TURN);

    expect(route('employee', 'Which of my courses are overdue?', { history })).toEqual({ tier: 'deterministic', reasons: ['known_intent'] });
  });

  it('sends a question the deterministic answerer knows to a model tier when a model is available', () => {
    expect(route('employee', 'Which of my courses are overdue?', { modelAvailable: true })).toEqual({ tier: 'standard', reasons: ['open_question'] });
    expect(route('employee', 'Quais são as notificações que estão pendentes pra mim?', { modelAvailable: true })).toEqual({ tier: 'standard', reasons: ['open_question'] });
    expect(route('employee', 'List my recommended courses', { modelAvailable: true }).tier).toBe('standard');
  });

  it('routes an action proposal to the model when a model is available even if its skill is published', () => {
    const skills: RolePolicy['skills'] = ['REQUEST_DECISIONS'];

    expect(route('finance', 'Approve R055', { policy: policy({ skills }), modelAvailable: true })).toEqual({ tier: 'deep', reasons: ['action_request'] });
  });

  it('does not route to the deterministic tier when the profile cannot run SQL', () => {
    expect(route('employee', 'Which of my courses are overdue?', { policy: policy({ tools: ['list_views'] }) }).tier).not.toBe('deterministic');
  });

  it('does not route to the deterministic tier when the question names another person', () => {
    expect(route('employee', 'What is overdue for other@example.test?')).toEqual({ tier: 'light', reasons: ['short_fact'] });
  });

  it('routes an action proposal to the deterministic tier only when its skill is published and no action tool is available', () => {
    const skills: RolePolicy['skills'] = ['REQUEST_DECISIONS'];

    expect(route('finance', 'Approve R055', { policy: policy({ skills }) })).toEqual({ tier: 'deterministic', reasons: ['known_intent'] });
    expect(route('finance', 'Approve R055')).toEqual({ tier: 'deep', reasons: ['action_request'] });
    expect(route('finance', 'Approve R055', { policy: policy({ skills }), actionTools: ['decide_request'] })).toEqual({ tier: 'deep', reasons: ['action_request'] });
  });

  it.each([
    ['manager', 'Manda um lembrete para quem tem curso vencendo sexta', ['action_request']],
    ['employee', 'Inscrever no curso C00055', ['action_request']],
    ['employee', 'Mark all my notifications as read', ['action_request']],
    ['finance', 'Marca todas as notificações como lidas', ['action_request']],
    ['training', 'Change the price of course DEMO-PAID-01 to 900 EUR', ['action_request']],
    ['training', 'Altera o preço do curso C00055 para 50 euros', ['action_request']],
    ['manager', 'Assign C00055 to my team by January 31', ['action_request']],
    ['training', 'Deactivate course C00012', ['action_request']],
    ['training', 'Compare compliance between Sales and Finance', ['comparison']],
    ['finance', 'Why are so many requests waiting at finance?', ['cause']],
    ['employee', 'Por que meu curso C00012 ainda não aparece?', ['cause']],
    ['employee', 'Qual a tendência de conclusões nos últimos meses?', ['trend']],
    ['manager', 'Show requests by business unit, stage and course', ['many_dimensions']],
    ['training', 'Compare paid requests by business unit and stage over time', ['comparison', 'trend', 'many_dimensions']],
    ['training', 'Faça 4 gráficos dos pedidos', ['chart_request']],
    ['manager', 'Build a report of my team', ['chart_request']],
    ['finance', 'Monta um relatório dos pedidos pagos', ['chart_request']],
    ['training', 'Show a dashboard with the KPIs', ['chart_request']],
  ] as const)('routes "%s: %s" to the deep tier', (role, question, reasons) => {
    expect(route(role, question)).toEqual({ tier: 'deep', reasons });
  });

  it('routes a question after more than 4 turns to the deep tier', () => {
    expect(route('employee', 'And the paid ones?', { history: Array.from({ length: 5 }, () => TURN) })).toEqual({ tier: 'deep', reasons: ['long_history'] });
    expect(route('employee', 'How many courses do I have?', { history: Array.from({ length: 4 }, () => TURN) }).tier).toBe('light');
  });

  it.each([
    ['employee', 'How many courses do I have?'],
    ['employee', 'Quantos cursos obrigatórios eu tenho?'],
    ['manager', 'When is the next deadline of my team?'],
  ] as const)('routes the short fact "%s: %s" to the light tier', (role, question) => {
    expect(route(role, question)).toEqual({ tier: 'light', reasons: ['short_fact'] });
  });

  it.each([
    ['manager', 'Show the courses by business unit', ['open_question', 'breakdown', 'several_dimensions']],
    ['employee', 'How many courses do I have that were recommended by someone other than my manager?', ['long_question', 'breakdown', 'several_dimensions']],
    ['finance', 'How many courses per business unit?', ['breakdown', 'several_dimensions']],
  ] as const)('routes "%s: %s" to the standard tier with its reasons', (role, question, reasons) => {
    expect(route(role, question)).toEqual({ tier: 'standard', reasons });
  });
});

it.each(['Prepare cinco slides para a reunião com os managers da CACIB.', 'Présentation de conformité', 'PowerPoint for managers'])('routes %s to the visual analysis tier', (question) => {
  expect(route('training', question, { modelAvailable: true })).toEqual({ tier: 'deep', reasons: ['chart_request'] });
});
