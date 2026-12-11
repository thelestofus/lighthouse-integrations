import { describe, expect, it } from 'vitest';
import { detectIntent } from '../../src/ai/deterministic/intent-detector.js';
import type { Role } from '../../src/platform/auth/user-context.js';

const MONDAY = new Date('2030-05-20T09:00:00Z');

describe('detectIntent', () => {
  it.each<[Role, string, object]>([
    ['employee', 'What is overdue or due soon for me?', { name: 'MY_OBLIGATIONS' }],
    ['employee', 'Please accept my pending recommendations', { name: 'ACCEPT_RECOMMENDATIONS' }],
    ['manager', 'Who in my team is at risk or overdue?', { name: 'TEAM_AT_RISK' }],
    ['manager', 'Who has courses due before 2030-07-01?', { name: 'TEAM_DUE_BEFORE', dueBy: '2030-07-01' }],
    ['manager', 'Who has courses due before Friday?', { name: 'TEAM_DUE_BEFORE', dueBy: '2030-05-24' }],
    ['manager', 'Remind who has a course due by Friday', { name: 'REMIND_TEAM', dueBy: '2030-05-24' }],
    ['manager', 'Remind the team about courses due tomorrow', { name: 'REMIND_TEAM', dueBy: '2030-05-21' }],
    ['training', 'What is the compliance rate by BU?', { name: 'COMPLIANCE_BY_BU' }],
    ['training', 'Which identities are unresolved?', { name: 'UNRESOLVED_IDENTITIES' }],
    ['training', 'Paid requests for courses already completed', { name: 'PAID_FOR_COMPLETED' }],
    ['training', 'Analyze certification CERT-1', { name: 'REVIEW_CERTIFICATION', targetId: 'CERT-1' }],
    ['finance', 'Which paid requests are pending at the finance stage?', { name: 'PENDING_FINANCE_REQUESTS' }],
    ['finance', 'Decide paid request 42', { name: 'REVIEW_PAID_REQUEST', targetId: '42' }],
  ])('maps %s question "%s"', (role, question, expected) => {
    expect(detectIntent(role, question, MONDAY)).toEqual(expected);
  });

  it('resolves a weekday that is today to today', () => {
    expect(detectIntent('manager', 'Remind who has a course due by Monday', MONDAY)).toEqual({
      name: 'REMIND_TEAM',
      dueBy: '2030-05-20',
    });
  });

  it.each<[Role, string]>([
    ['employee', 'Tell me a joke'],
    ['manager', 'Remind everyone about courses'],
    ['training', 'Analyze certification'],
    ['finance', 'Analyze paid request'],
    ['finance', 'What is the weather?'],
  ])('does not map %s question "%s"', (role, question) => {
    expect(detectIntent(role, question, MONDAY)).toBeUndefined();
  });

  it('never gives a role the intents of another role', () => {
    expect(detectIntent('employee', 'Who in my team is at risk?', MONDAY)).toBeUndefined();
    expect(detectIntent('finance', 'Analyze certification CERT-1', MONDAY)).toBeUndefined();
  });
});
