import type { Role } from '../../platform/auth/user-context.js';
import { personKpiIntent } from './person-kpi-intent.js';
import type { PersonKpiMetric } from './person-kpi-messages.js';
import { Question } from './question.js';

export type IntentName =
  | 'MY_OBLIGATIONS'
  | 'MY_OVERDUE'
  | 'MY_DUE_SOON'
  | 'MY_PENDING_TRAININGS'
  | 'MY_NEXT_DEADLINE'
  | 'MY_COMPLIANCE'
  | 'MY_RECOMMENDATIONS'
  | 'ACCEPT_RECOMMENDATIONS'
  | 'TEAM_AT_RISK'
  | 'TEAM_NON_COMPLIANT'
  | 'TEAM_AT_RISK_OR_NON_COMPLIANT'
  | 'TEAM_COMPLIANCE'
  | 'OVERDUE_TRAININGS'
  | 'TEAM_OVERDUE_RANKING'
  | 'TEAM_DUE_BEFORE'
  | 'REMIND_TEAM'
  | 'COMPLIANCE_BY_BU'
  | 'BU_PEOPLE'
  | 'UNRESOLVED_IDENTITIES'
  | 'PAID_FOR_COMPLETED'
  | 'REVIEW_CERTIFICATION'
  | 'REQUESTS_AT_TRAINING'
  | 'REQUESTS_BY_BU'
  | 'IFCAM_LAST_SYNC'
  | 'PENDING_FINANCE_REQUESTS'
  | 'FINANCE_APPROVED'
  | 'REVIEW_PAID_REQUEST'
  | 'MANAGER_PENDING_REQUESTS'
  | 'DECIDE_REQUESTS'
  | 'PERSON_KPI';

export type PersonState = 'NON_COMPLIANT' | 'AT_RISK' | 'COMPLIANT';

export interface Intent {
  readonly name: IntentName;
  readonly dueBy?: string;
  readonly targetId?: string;
  readonly subject?: string;
  readonly personState?: PersonState;
  readonly metric?: PersonKpiMetric;
  readonly personName?: string;
}

const WEEKDAYS = [
  ['sunday', 'domingo'],
  ['monday', 'segunda'],
  ['tuesday', 'terca'],
  ['wednesday', 'quarta'],
  ['thursday', 'quinta'],
  ['friday', 'sexta'],
  ['saturday', 'sabado'],
];
const ISO_DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const TARGET_ID = /\b(?:certification|request)\s+#?([a-z0-9][a-z0-9_-]{0,63})\b/i;
const UNIT_NAME = /(?<![\p{L}\p{N}_])\p{Lu}[\p{Lu}\p{N}&]{1,9}(?![\p{L}\p{N}_])/gu;
const TOPIC_ACRONYMS = new Set(['BU', 'IFCAM', 'EUR']);
const DECISION_WORDS = [
  'approve',
  'reject',
  'aprova',
  'aprove',
  'aprovar',
  'aprovem',
  'rejeita',
  'rejeitar',
  'recusa',
  'recusar',
  'recuse',
];
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function formatDate(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

function resolveDate(question: Question, today: Date): string | undefined {
  const iso = ISO_DATE.exec(question.text)?.[1];
  if (iso !== undefined) return iso;
  if (question.hasPhrase('tomorrow', 'amanha')) return formatDate(today.getTime() + MS_PER_DAY);
  const weekday = WEEKDAYS.findIndex((names) => question.hasPhrase(...names));
  if (weekday < 0) return undefined;
  const daysAhead = (weekday - today.getUTCDay() + 7) % 7;
  return formatDate(today.getTime() + daysAhead * MS_PER_DAY);
}

function mentionsOverdue(question: Question): boolean {
  return question.hasStem('overdue', 'atras', 'vencid');
}

function mentionsDueSoon(question: Question): boolean {
  return question.hasStem('soon', 'upcoming', 'breve', 'proxim', 'vence', 'vencer');
}

function decisionIntent(question: Question, targetId: string | undefined): Intent | undefined {
  return question.hasWord(...DECISION_WORDS) && targetId === undefined ? { name: 'DECIDE_REQUESTS' } : undefined;
}

function isCountingOrComparing(question: Question): boolean {
  return question.hasStem('quant') || question.hasWord('many', 'much', 'than', 'other', 'outr');
}

function recommendationIntent(question: Question): Intent | undefined {
  if (!question.hasStem('recommend', 'recomend') || isCountingOrComparing(question)) return undefined;
  return { name: question.hasStem('accept', 'aceit') ? 'ACCEPT_RECOMMENDATIONS' : 'MY_RECOMMENDATIONS' };
}

function deadlineIntent(question: Question): Intent | undefined {
  const next = question.hasStem('next', 'proxim', 'seguinte');
  return next && question.hasStem('deadline', 'prazo', 'due', 'venc', 'train', 'cours', 'curso', 'formac')
    ? { name: 'MY_NEXT_DEADLINE' }
    : undefined;
}

function obligationIntent(question: Question): Intent | undefined {
  const overdue = mentionsOverdue(question);
  const dueSoon = mentionsDueSoon(question);
  if (overdue && !dueSoon) return { name: 'MY_OVERDUE' };
  if (dueSoon && !overdue) return { name: 'MY_DUE_SOON' };
  if (overdue || dueSoon) return { name: 'MY_OBLIGATIONS' };
  if (question.hasStem('pending', 'pendente')) return { name: 'MY_PENDING_TRAININGS' };
  return question.hasStem('due', 'deadline', 'prazo') ? { name: 'MY_OBLIGATIONS' } : undefined;
}

function employeeIntent(question: Question): Intent | undefined {
  const recommendation = recommendationIntent(question);
  if (recommendation !== undefined) return recommendation;
  if (question.hasStem('complian', 'conform')) return { name: 'MY_COMPLIANCE' };
  return deadlineIntent(question) ?? obligationIntent(question);
}

function teamStatusIntent(question: Question): Intent | undefined {
  const atRisk = question.hasStem('risk', 'risco');
  const negated = question.hasWord('non', 'nao', 'not') && question.hasStem('complian', 'conform');
  const nonCompliant = mentionsOverdue(question) || question.hasWord('late', 'behind') || negated;
  if (atRisk && nonCompliant) return { name: 'TEAM_AT_RISK_OR_NON_COMPLIANT' };
  if (atRisk) return { name: 'TEAM_AT_RISK' };
  if (nonCompliant) return { name: 'TEAM_NON_COMPLIANT' };
  return question.hasStem('complian', 'conform') ? { name: 'TEAM_COMPLIANCE' } : undefined;
}

function managerIntent(question: Question, today: Date): Intent | undefined {
  const decision = decisionIntent(question, TARGET_ID.exec(question.original)?.[1]);
  if (decision !== undefined) return decision;
  const dueBy = resolveDate(question, today);
  if (question.hasStem('remind', 'lembr')) {
    return dueBy === undefined ? undefined : { name: 'REMIND_TEAM', dueBy };
  }
  if (mentionsOverdue(question) && question.hasWord('most', 'mais', 'ranking', 'top')) {
    return { name: 'TEAM_OVERDUE_RANKING' };
  }
  if (question.hasStem('due', 'deadline', 'vence', 'prazo') && question.hasWord('before', 'by', 'until', 'antes', 'ate')) {
    return dueBy === undefined ? undefined : { name: 'TEAM_DUE_BEFORE', dueBy };
  }
  if (question.hasStem('pending', 'wait', 'aguard', 'pendente') && question.hasStem('request', 'pedido', 'solicita')) {
    return { name: 'MANAGER_PENDING_REQUESTS' };
  }
  return teamStatusIntent(question);
}

function asksForPeople(question: Question): boolean {
  return question.hasStem('people', 'person', 'pessoa', 'employee', 'colaborador', 'funcionari', 'member', 'membro') || question.hasWord('who', 'quem');
}

function namesBusinessUnit(question: Question): boolean {
  if (question.hasWord('bu', 'bus') || question.hasStem('unidade') || question.hasPhrase('business unit')) return true;
  return (question.original.match(UNIT_NAME) ?? []).some((token) => !TOPIC_ACRONYMS.has(token));
}

function groupsByBusinessUnit(question: Question): boolean {
  return question.hasWord('por', 'per', 'by', 'each', 'cada') || question.hasStem('rate', 'taxa');
}

function personStateOf(question: Question): PersonState | undefined {
  if (question.hasStem('overdue', 'atras', 'vencid') || question.hasPhrase('non-compliant', 'non compliant', 'noncompliant', 'nao conform')) {
    return 'NON_COMPLIANT';
  }
  if (question.hasStem('risk', 'risco')) return 'AT_RISK';
  return question.hasWord('compliant', 'conforme', 'conformes') ? 'COMPLIANT' : undefined;
}

function businessUnitPeopleIntent(question: Question): Intent | undefined {
  if (!asksForPeople(question) || !namesBusinessUnit(question) || groupsByBusinessUnit(question)) return undefined;
  if (question.hasStem('request', 'pedido')) return undefined;
  const personState = personStateOf(question);
  return { name: 'BU_PEOPLE', subject: question.original, ...(personState === undefined ? {} : { personState }) };
}

function trainingIntent(question: Question): Intent | undefined {
  const personKpi = personKpiIntent(question);
  if (personKpi !== undefined) return personKpi;
  const targetId = TARGET_ID.exec(question.original)?.[1];
  const about = (...stems: string[]) => question.hasStem(...stems);
  const decision = decisionIntent(question, targetId);
  if (decision !== undefined) return decision;
  if (about('certification') && about('analy', 'validat', 'review', 'analis', 'revis')) {
    return targetId === undefined ? undefined : { name: 'REVIEW_CERTIFICATION', targetId };
  }
  if (about('paid', 'pago') && about('completed', 'already', 'conclu')) return { name: 'PAID_FOR_COMPLETED' };
  if (about('identit', 'unresolved')) return { name: 'UNRESOLVED_IDENTITIES' };
  if (about('sync', 'sincroniz', 'ifcam') && about('chang', 'mud', 'alter', 'exception', 'excec')) return { name: 'IFCAM_LAST_SYNC' };
  const people = businessUnitPeopleIntent(question);
  if (people !== undefined) return people;
  if (about('overdue', 'atras', 'vencid')) return { name: 'OVERDUE_TRAININGS' };
  if (about('request', 'pedido') && about('business', 'unidade')) return { name: 'REQUESTS_BY_BU' };
  if (about('wait', 'await', 'aguard', 'pending', 'pendente') && about('training', 'formac')) {
    return { name: 'REQUESTS_AT_TRAINING' };
  }
  if (about('compliance', 'conformidade', 'rate', 'taxa', 'business', 'unidade') || question.hasWord('bu')) {
    return { name: 'COMPLIANCE_BY_BU' };
  }
  return undefined;
}

function financeIntent(question: Question): Intent | undefined {
  const targetId = TARGET_ID.exec(question.original)?.[1];
  const about = (...stems: string[]) => question.hasStem(...stems);
  const decision = decisionIntent(question, targetId);
  if (decision !== undefined) return decision;
  if (about('request', 'pedido') && (about('analy', 'decid', 'review', 'analis', 'revis') || question.hasWord(...DECISION_WORDS))) {
    return targetId === undefined ? undefined : { name: 'REVIEW_PAID_REQUEST', targetId };
  }
  if (about('approv', 'aprov')) return { name: 'FINANCE_APPROVED' };
  if (about('pending', 'pendente', 'wait', 'await', 'aguard', 'finance', 'finan', 'paid', 'pago', 'request', 'pedido')) {
    return { name: 'PENDING_FINANCE_REQUESTS' };
  }
  return undefined;
}

export function detectIntent(role: Role, text: string, today: Date): Intent | undefined {
  const question = new Question(text);
  switch (role) {
    case 'employee':
      return employeeIntent(question);
    case 'manager':
      return managerIntent(question, today);
    case 'training':
      return trainingIntent(question);
    case 'finance':
      return financeIntent(question);
  }
}

export const ACTION_INTENTS: ReadonlySet<IntentName> = new Set([
  'REMIND_TEAM',
  'ACCEPT_RECOMMENDATIONS',
  'REVIEW_CERTIFICATION',
  'REVIEW_PAID_REQUEST',
  'DECIDE_REQUESTS',
]);
