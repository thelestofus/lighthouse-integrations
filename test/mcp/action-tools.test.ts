import type { ComplianceClient } from '../../src/mcp/compliance-client.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import { actionToolNames } from '../../src/ai/role-policy.js';
import { ActionRunner } from '../../src/mcp/action-runner.js';
import { ActionTools } from '../../src/mcp/action-tools.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import type { LearningCall, LearningClient, LearningResult } from '../../src/mcp/learning-client.js';
import type { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role } from '../../src/platform/auth/user-context.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';

const TOKEN = 'user-access-token';
const ALL_ACTIONS: string[] = [...actionToolNames];

function policy(tools: string[]): RolePolicy {
  return { enabled: true, skills: [], model: 'default', prompt: '', tools: tools as RolePolicy['tools'], sections: TEST_SECTIONS };
}

function session(role: Role, tools = ALL_ACTIONS, token: string | null = TOKEN): InvestigationSession {
  const user = { subject: 's', username: 'u', email: 'u@example.test', role };
  return new InvestigationSession('investigation-1', user, Number.MAX_SAFE_INTEGER, 12, policy(tools), token ?? undefined);
}

let rows: Record<string, unknown>[];
let queries: string[];
let lookupUsers: unknown[];
let calls: LearningCall[];
let answer: LearningResult;
let configured: boolean;
let capture: LogCapture;
let actions: ActionTools;

beforeEach(() => {
  rows = [];
  queries = [];
  lookupUsers = [];
  calls = [];
  configured = true;
  answer = { outcome: 'success', status: 200, body: { done: true } };
  capture = new LogCapture();
  const executor = {
    run: vi.fn(async (user: unknown, sql: { text: string } | string) => {
      lookupUsers.push(user);
      queries.push(typeof sql === 'string' ? sql : JSON.stringify(sql));
      return { rows, truncated: false };
    }),
  } as unknown as ScopedQueryExecutor;
  const learning = {
    get configured() {
      return configured;
    },
    post: vi.fn(async (call: LearningCall) => {
      calls.push(call);
      return answer;
    }),
  } as unknown as LearningClient;
  actions = new ActionTools(new ActionRunner(new SqlGuard(), executor, learning, capture.logger, { configured: true } as ComplianceClient));
});

describe('ActionTools availability', () => {
  it('offers each action only to the roles Lighthouse allows to perform it', () => {
    expect(ALL_ACTIONS.filter((tool) => actions.available(session('employee'), tool as never))).toEqual([
      'accept_recommendations', 'enrol_course', 'request_training', 'register_certification', 'mark_notifications_read',
    ]);
    expect(ALL_ACTIONS.filter((tool) => actions.available(session('manager'), tool as never))).toEqual([
      'decide_request', 'accept_recommendations', 'enrol_course', 'send_reminder', 'request_training', 'register_certification',
      'mark_notifications_read', 'assign_course', 'assign_path',
    ]);
    expect(ALL_ACTIONS.filter((tool) => actions.available(session('training'), tool as never))).toEqual([
      'decide_request', 'decide_certification', 'accept_recommendations', 'enrol_course', 'request_training', 'register_certification',
      'mark_notifications_read', 'assign_course', 'assign_path', 'create_path', 'create_course', 'update_course', 'deactivate_course', 'update_notification_settings',
      'set_approvers', 'run_ifcam_sync',
    ]);
    expect(ALL_ACTIONS.filter((tool) => actions.available(session('finance'), tool as never))).toEqual(['decide_request', 'mark_notifications_read']);
  });

  it('needs the tool in the published policy, the user token and the Learning URL', () => {
    expect(actions.available(session('training', ['run_sql']), 'decide_request')).toBe(false);
    expect(actions.available(session('training', ALL_ACTIONS, null), 'decide_request')).toBe(false);
    const withoutPolicy = new InvestigationSession('i', { subject: 's', username: 'u', email: 'e', role: 'training' }, Number.MAX_SAFE_INTEGER, 12, undefined, TOKEN);
    expect(actions.available(withoutPolicy, 'decide_request')).toBe(false);
    configured = false;
    expect(actions.available(session('training'), 'decide_request')).toBe(false);
  });

  it('lists the actions a planned session will offer before it opens', () => {
    expect(actions.availableFor('manager', policy(['run_sql', 'decide_request', 'accept_recommendations', 'enrol_course', 'send_reminder']), true)).toEqual(['decide_request', 'accept_recommendations', 'enrol_course', 'send_reminder']);
    expect(actions.availableFor('finance', policy(ALL_ACTIONS), true)).toEqual(['decide_request', 'mark_notifications_read']);
    expect(actions.availableFor('finance', policy(['run_sql', 'decide_request', 'send_reminder']), true)).toEqual(['decide_request']);
    expect(actions.availableFor('manager', policy(ALL_ACTIONS), false)).toEqual([]);
    expect(actions.availableFor('manager', undefined, true)).toEqual([]);
    configured = false;
    expect(actions.availableFor('manager', policy(ALL_ACTIONS), true)).toEqual([]);
  });
});

describe('decide_request', () => {
  it('does not send an action when cancellation arrives during the validation query', async () => {
    const current = session('training');
    rows = [{ stage: 'TRAINING', version: 4 }];
    const pending = actions.decideRequest(current, { requestId: 'R055', decision: 'APPROVE' });
    current.close();
    expect((await pending).outcome).toBe('rejected');
    expect(calls).toHaveLength(0);
  });

  it('decides a visible request at the stage of the role with its current version and the user token', async () => {
    rows = [{ stage: 'TRAINING', version: 4 }];
    const result = await actions.decideRequest(session('training'), { requestId: 'R055', decision: 'APPROVE' });
    expect(result).toEqual({ outcome: 'success', payload: { done: true, action: 'decide_request', target: 'R055' }, count: 1 });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('training_requests');
    expect(queries[0]).toContain("'R055'");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: '/api/learning/requests/R055/decisions',
      token: TOKEN,
      body: { decision: 'APPROVE', comment: '', expectedStage: 'TRAINING', expectedVersion: 4 },
    });
    expect(calls[0]?.idempotencyKey).toMatch(/^[0-9a-f]{40}$/);
  });

  it('uses the same idempotency key when the same decision is retried in the investigation', async () => {
    rows = [{ stage: 'TRAINING', version: 4 }];
    await actions.decideRequest(session('training'), { requestId: 'R055', decision: 'APPROVE' });
    await actions.decideRequest(session('training'), { requestId: 'R055', decision: 'APPROVE' });
    expect(calls[0]?.idempotencyKey).toBe(calls[1]?.idempotencyKey);
  });

  it('refuses requests outside the scope or the stage of the role without calling Lighthouse', async () => {
    rows = [];
    expect((await actions.decideRequest(session('manager'), { requestId: 'R055', decision: 'APPROVE' })).payload).toEqual({ error: 'Request R055 is not visible to this profile' });
    rows = [{ stage: 'FINANCE', version: 1 }];
    expect((await actions.decideRequest(session('manager'), { requestId: 'R055', decision: 'APPROVE' })).payload).toEqual({ error: 'Request R055 is not waiting for this profile' });
    expect(calls).toEqual([]);
  });

  it('needs a reason to reject and a valid id', async () => {
    rows = [{ stage: 'TRAINING', version: 1 }];
    expect((await actions.decideRequest(session('training'), { requestId: 'R055', decision: 'REJECT', comment: ' ' })).outcome).toBe('rejected');
    expect((await actions.decideRequest(session('training'), { requestId: "R1' or 1=1", decision: 'APPROVE' })).payload).toEqual({ error: 'The request id is not valid' });
    expect(queries).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('refuses an action the role cannot perform even when the model calls it', async () => {
    const result = await actions.decideRequest(session('employee'), { requestId: 'R055', decision: 'APPROVE' });
    expect(result.payload).toEqual({ error: 'Action disabled for this profile' });
    expect(calls).toEqual([]);
  });

  it('passes the refusal of Lighthouse back without the token and logs the outcome', async () => {
    rows = [{ stage: 'TRAINING', version: 4 }];
    answer = { outcome: 'rejected', status: 409, body: { title: 'Conflict', detail: 'The request changed' } };
    const result = await actions.decideRequest(session('training'), { requestId: 'R055', decision: 'APPROVE' });
    expect(result).toEqual({ outcome: 'rejected', payload: { error: 'Lighthouse refused the action', status: 409, title: 'Conflict', detail: 'The request changed' }, count: 0 });
    expect(capture.byOperation('mcp.action')).toEqual([expect.objectContaining({ tool: 'decide_request', outcome: 'rejected', status: 409 })]);
    expect(capture.raw()).not.toContain(TOKEN);
  });
});

describe('decide_certification', () => {
  it('validates a visible certification with its current version', async () => {
    rows = [{ version: 2 }];
    await actions.decideCertification(session('training'), { certificationId: 'CERT9', decision: 'VALIDATE' });
    expect(calls[0]).toMatchObject({ path: '/api/learning/certifications/CERT9/decisions', body: { decision: 'VALIDATE', comment: '', expectedVersion: 2 } });
  });
});

describe('accept_recommendations', () => {
  it('accepts only recommendations visible to the person', async () => {
    rows = [{ id: 'A1' }];
    expect((await actions.acceptRecommendations(session('employee'), ['A1', 'A2'])).payload).toEqual({ error: 'Recommendations not visible to this profile: A2' });
    expect(calls).toEqual([]);
    rows = [{ id: 'A1' }, { id: 'A2' }];
    await actions.acceptRecommendations(session('employee'), ['A1', 'A2']);
    expect(calls[0]).toMatchObject({ path: '/api/learning/assignments/accept', body: { assignmentIds: ['A1', 'A2'] } });
  });
});

describe('enrol_course', () => {
  it('enrols only in courses the person can self-enrol in', async () => {
    rows = [{ can_self_enrol: false }];
    expect((await actions.enrolCourse(session('employee'), 'C00221')).payload).toEqual({ error: 'Course C00221 is not open for self-enrolment for this person' });
    expect(calls).toEqual([]);
    rows = [{ can_self_enrol: true }];
    const result = await actions.enrolCourse(session('employee'), 'C00221');
    expect(result.outcome).toBe('success');
    expect(calls[0]).toMatchObject({ path: '/api/learning/enrolments', token: TOKEN, body: { courseId: 'C00221' } });
  });
});

describe('send_reminder', () => {
  it('uses a single scoped call for all overdue reports and returns only confirmed counts', async () => {
    answer = { ...answer, data: { sent: 43, alreadyNotified: 10, batches: 1, hidden: 'private' } };
    const input = { dueBy: '2027-02-01', message: 'Please finish', allOverduePeople: 53 };
    const result = await actions.sendReminder(session('manager'), input);
    expect(result.payload).toEqual({ done: true, action: 'send_reminder', target: 'all_overdue', sent: 43, alreadyNotified: 10, batches: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: '/api/learning/reminders/overdue', token: TOKEN,
      body: { message: input.message, dueBy: input.dueBy, expectedPeople: 53 } });
  });

  it('never defaults to a whole team when recipients are missing or ambiguous', async () => {
    const input = { dueBy: '2027-02-01', message: 'Please finish' };
    expect((await actions.sendReminder(session('manager'), input)).outcome).toBe('rejected');
    expect((await actions.sendReminder(session('manager'), { ...input, allOverduePeople: 53, recipients: [] })).outcome).toBe('rejected');
    expect((await actions.sendReminder(session('training'), { ...input, allOverduePeople: 53 })).outcome).toBe('rejected');
    expect(calls).toHaveLength(0);
  });

  it('sends the reminder through Lighthouse for a manager', async () => {
    const input = { dueBy: '2026-12-31', message: 'Please finish', recipients: [{ personId: '00000000-0000-0000-0000-000000000001', courseIds: ['C00010'] }] };
    const result = await actions.sendReminder(session('manager'), input);
    expect(result.outcome).toBe('success');
    expect(calls[0]).toMatchObject({ path: '/api/learning/reminders', token: TOKEN, body: input });
  });
});

describe('action lookups', () => {
  it('always run against the baseline even when the session carries a scenario', async () => {
    const scoped = session('training');
    const user = { ...scoped.user, scenarioId: '00000000-0000-0000-0000-000000000002' };
    const withScenario = new InvestigationSession('investigation-1', user, Number.MAX_SAFE_INTEGER, 12, policy(ALL_ACTIONS), TOKEN);
    rows = [{ can_self_enrol: true }];

    await actions.enrolCourse(withScenario, 'C00221');

    expect(lookupUsers).toEqual([scoped.user]);
  });
});
