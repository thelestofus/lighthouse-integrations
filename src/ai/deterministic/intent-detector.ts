import type { Role } from '../../platform/auth/user-context.js';
import { Question } from './question.js';

export type IntentName =
  | 'MY_OBLIGATIONS'
  | 'MY_OVERDUE'
  | 'MY_DUE_SOON'
  | 'ACCEPT_RECOMMENDATIONS'
  | 'TEAM_AT_RISK'
  | 'TEAM_OVERDUE_RANKING'
  | 'TEAM_DUE_BEFORE'
  | 'REMIND_TEAM'
  | 'COMPLIANCE_BY_BU'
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
  | 'DECIDE_REQUESTS';

export interface Intent {
  readonly name: IntentName;
  readonly dueBy?: string;
  readonly targetId?: string;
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

function employeeIntent(question: Question): Intent | undefined {
  if (question.hasStem('accept', 'aceit') && question.hasStem('recommend', 'recomend')) {
    return { name: 'ACCEPT_RECOMMENDATIONS' };
  }
  const overdue = mentionsOverdue(question);
  const dueSoon = mentionsDueSoon(question);
  if (overdue && !dueSoon) return { name: 'MY_OVERDUE' };
  if (dueSoon && !overdue) return { name: 'MY_DUE_SOON' };
  if (overdue || dueSoon || question.hasStem('due', 'pending', 'deadline', 'prazo', 'pendente')) {
    return { name: 'MY_OBLIGATIONS' };
  }
  return undefined;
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
  if (mentionsOverdue(question) || question.hasStem('risk', 'risco') || question.hasWord('late', 'behind')) {
    return { name: 'TEAM_AT_RISK' };
  }
  return undefined;
}

function trainingIntent(question: Question): Intent | undefined {
  const targetId = TARGET_ID.exec(question.original)?.[1];
  const about = (...stems: string[]) => question.hasStem(...stems);
  const decision = decisionIntent(question, targetId);
  if (decision !== undefined) return decision;
  if (about('certification') && about('analy', 'validat', 'review', 'analis', 'revis')) {
    return targetId === undefined ? undefined : { name: 'REVIEW_CERTIFICATION', targetId };
  }
  if (about('paid', 'pago') && about('completed', 'already', 'conclu')) return { name: 'PAID_FOR_COMPLETED' };
  if (about('identit', 'unresolved')) return { name: 'UNRESOLVED_IDENTITIES' };
  if (about('sync', 'sincroniz') && about('chang', 'mud', 'alter')) return { name: 'IFCAM_LAST_SYNC' };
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
