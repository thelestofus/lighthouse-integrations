import type { UserContext } from '../../platform/auth/user-context.js';
import type { RolePolicy } from '../role-policy.js';
import { detectIntent, type Intent, type IntentName } from './intent-detector.js';
import { Question } from './question.js';

export const SKILL_BY_INTENT: Readonly<Partial<Record<IntentName, RolePolicy['skills'][number]>>> = {
  REMIND_TEAM: 'REMINDER',
  ACCEPT_RECOMMENDATIONS: 'ACCEPT_RECOMMENDATIONS',
  REVIEW_CERTIFICATION: 'CERTIFICATION_REVIEW',
  REVIEW_PAID_REQUEST: 'PAID_REQUEST_REVIEW',
  DECIDE_REQUESTS: 'REQUEST_DECISIONS',
  MANAGER_PENDING_REQUESTS: 'REQUEST_DECISIONS',
};

export function skillAllows(intent: Intent, policy: RolePolicy | undefined): boolean {
  const skill = SKILL_BY_INTENT[intent.name];
  return policy === undefined || skill === undefined || policy.skills.includes(skill);
}

export function mentionsAnotherPerson(user: UserContext, question: Question): boolean {
  if (user.role === 'training') return false;
  return question.emails().some((email) => email !== user.email.toLowerCase());
}

export function answerableIntent(user: UserContext, text: string, today: Date, policy: RolePolicy | undefined): Intent | undefined {
  if (policy !== undefined && !policy.tools.includes('run_sql')) return undefined;
  if (mentionsAnotherPerson(user, new Question(text))) return undefined;
  const intent = detectIntent(user.role, text, today);
  return intent !== undefined && skillAllows(intent, policy) ? intent : undefined;
}
