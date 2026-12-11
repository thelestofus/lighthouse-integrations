import type { Role } from '../../platform/auth/user-context.js';

export type IntentName =
  | 'MY_OBLIGATIONS'
  | 'ACCEPT_RECOMMENDATIONS'
  | 'TEAM_AT_RISK'
  | 'TEAM_DUE_BEFORE'
  | 'REMIND_TEAM'
  | 'COMPLIANCE_BY_BU'
  | 'UNRESOLVED_IDENTITIES'
  | 'PAID_FOR_COMPLETED'
  | 'REVIEW_CERTIFICATION'
  | 'PENDING_FINANCE_REQUESTS'
  | 'REVIEW_PAID_REQUEST';

export interface Intent {
  readonly name: IntentName;
  readonly dueBy?: string;
  readonly targetId?: string;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ISO_DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const TARGET_ID = /\b(?:certification|request)\s+#?([a-z0-9][a-z0-9_-]{0,63})\b/i;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const CAPABILITIES: Record<Role, string[]> = {
  employee: [
    'What is overdue or due soon for me?',
    'Accept my pending recommendations',
  ],
  manager: [
    'Who in my team is at risk or overdue?',
    'Who in my team has courses due before Friday?',
    'Remind who has a course due by Friday',
  ],
  training: [
    'What is the compliance rate by business unit?',
    'Which identities are unresolved?',
    'Which paid requests are for courses the person already completed?',
    'Analyze certification <id>',
  ],
  finance: ['Which paid requests are pending at the finance stage?', 'Analyze paid request <id>'],
};

function resolveDate(text: string, today: Date): string | undefined {
  const iso = ISO_DATE.exec(text)?.[1];
  if (iso !== undefined) return iso;
  if (text.includes('tomorrow')) return formatDate(today.getTime() + MS_PER_DAY);
  const weekday = WEEKDAYS.findIndex((name) => text.includes(name));
  if (weekday < 0) return undefined;
  const daysAhead = (weekday - today.getUTCDay() + 7) % 7;
  return formatDate(today.getTime() + daysAhead * MS_PER_DAY);
}

function formatDate(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

function hasAny(text: string, words: string[]): boolean {
  return words.some((word) => text.includes(word));
}

function employeeIntent(text: string): Intent | undefined {
  if (text.includes('accept') && text.includes('recommend')) return { name: 'ACCEPT_RECOMMENDATIONS' };
  if (hasAny(text, ['overdue', 'due', 'pending', 'deadline'])) return { name: 'MY_OBLIGATIONS' };
  return undefined;
}

function managerIntent(text: string, today: Date): Intent | undefined {
  const dueBy = resolveDate(text, today);
  if (text.includes('remind')) {
    return dueBy === undefined ? undefined : { name: 'REMIND_TEAM', dueBy };
  }
  if (hasAny(text, ['due', 'deadline']) && hasAny(text, ['before', 'by ', 'until'])) {
    return dueBy === undefined ? undefined : { name: 'TEAM_DUE_BEFORE', dueBy };
  }
  if (hasAny(text, ['risk', 'overdue', 'late', 'behind'])) return { name: 'TEAM_AT_RISK' };
  return undefined;
}

function trainingIntent(text: string, original: string): Intent | undefined {
  const targetId = TARGET_ID.exec(original)?.[1];
  if (text.includes('certification') && hasAny(text, ['analy', 'validat', 'review'])) {
    return targetId === undefined ? undefined : { name: 'REVIEW_CERTIFICATION', targetId };
  }
  if (text.includes('paid') && hasAny(text, ['completed', 'already'])) {
    return { name: 'PAID_FOR_COMPLETED' };
  }
  if (hasAny(text, ['identit', 'unresolved'])) return { name: 'UNRESOLVED_IDENTITIES' };
  if (hasAny(text, ['compliance', 'rate', 'business unit', ' bu'])) return { name: 'COMPLIANCE_BY_BU' };
  return undefined;
}

function financeIntent(text: string, original: string): Intent | undefined {
  const targetId = TARGET_ID.exec(original)?.[1];
  if (text.includes('request') && hasAny(text, ['analy', 'decid', 'review', 'approve'])) {
    return targetId === undefined ? undefined : { name: 'REVIEW_PAID_REQUEST', targetId };
  }
  if (hasAny(text, ['pending', 'finance', 'paid', 'request'])) return { name: 'PENDING_FINANCE_REQUESTS' };
  return undefined;
}

export function detectIntent(role: Role, question: string, today: Date): Intent | undefined {
  const text = ` ${question.toLowerCase()}`;
  switch (role) {
    case 'employee':
      return employeeIntent(text);
    case 'manager':
      return managerIntent(text, today);
    case 'training':
      return trainingIntent(text, question);
    case 'finance':
      return financeIntent(text, question);
  }
}

export const ACTION_INTENTS: ReadonlySet<IntentName> = new Set([
  'REMIND_TEAM',
  'ACCEPT_RECOMMENDATIONS',
  'REVIEW_CERTIFICATION',
  'REVIEW_PAID_REQUEST',
]);
