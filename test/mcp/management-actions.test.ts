import type { ComplianceClient } from '../../src/mcp/compliance-client.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actionToolNames, type RolePolicy } from '../../src/ai/role-policy.js';
import { ActionRunner } from '../../src/mcp/action-runner.js';
import { CatalogActions } from '../../src/mcp/catalog-actions.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import type { LearningCall, LearningClient, LearningResult } from '../../src/mcp/learning-client.js';
import type { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SelfServiceActions } from '../../src/mcp/self-service-actions.js';
import { SettingsActions } from '../../src/mcp/settings-actions.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role } from '../../src/platform/auth/user-context.js';
import { LogCapture } from '../support/log-capture.js';

const TOKEN = 'user-access-token';
const ANA = '00000000-0000-0000-0000-0000000000a1';
const BRUNO = '00000000-0000-0000-0000-0000000000b2';
const CARLA = '00000000-0000-0000-0000-0000000000c3';
const COURSE = {
  id: 'DEMO-PAID-01',
  title: 'Advanced Risk Management Certification',
  description: 'Risk.',
  provider: 'External Academy',
  providerContentId: 'ext-1',
  category: 'Risk',
  durationHours: 12,
  costEur: 1200,
  active: true,
  url: 'https://academy.example.test/risk',
  version: 3,
};

interface Sent {
  readonly method: 'POST' | 'PUT';
  readonly call: LearningCall;
}

function session(role: Role, tools: readonly string[] = actionToolNames): InvestigationSession {
  const policy = { enabled: true, skills: [], model: 'default', prompt: '', tools } as unknown as RolePolicy;
  return new InvestigationSession('investigation-1', { subject: 's', username: 'u', email: 'u@example.test', role }, Number.MAX_SAFE_INTEGER, 12, policy, TOKEN);
}

let sent: Sent[];
let reads: string[];
let readAnswer: LearningResult;
let answer: LearningResult;
let selfService: SelfServiceActions;
let catalog: CatalogActions;
let settings: SettingsActions;

beforeEach(() => {
  sent = [];
  reads = [];
  readAnswer = { outcome: 'success', status: 200, body: { done: true }, data: COURSE };
  answer = { outcome: 'success', status: 200, body: { done: true }, data: {} };
  const learning = {
    configured: true,
    post: vi.fn(async (call: LearningCall) => {
      sent.push({ method: 'POST', call });
      return answer;
    }),
    put: vi.fn(async (call: LearningCall) => {
      sent.push({ method: 'PUT', call });
      return answer;
    }),
    get: vi.fn(async (path: string) => {
      reads.push(path);
      return readAnswer;
    }),
  } as unknown as LearningClient;
  const executor = { run: vi.fn() } as unknown as ScopedQueryExecutor;
  const runner = new ActionRunner(new SqlGuard(), executor, learning, new LogCapture().logger, { configured: false } as ComplianceClient);
  selfService = new SelfServiceActions(runner);
  catalog = new CatalogActions(runner, { now: () => new Date('2026-12-14T12:00:00Z') });
  settings = new SettingsActions(runner);
});

describe('learning paths', () => {
  const definition = { title: 'Onboarding', modules: [{ courseId: 'C2', mandatory: true }, { courseId: 'C1', mandatory: false }] };

  it('creates an ordered path for Training and returns its identity for a later assignment', async () => {
    answer = { ...answer, status: 201, data: { pathId: 'LP002', revision: 0, available: true, ...definition } };
    const training = session('training');
    const result = await catalog.createPath(training, { ...definition, title: '  Onboarding  ' });
    expect(result.payload).toMatchObject({ done: true, action: 'create_path', pathId: 'LP002', revision: 0, title: 'Onboarding' });
    expect(sent).toEqual([{ method: 'POST', call: {
      token: TOKEN, path: '/api/learning/paths', body: definition, idempotencyKey: expect.stringMatching(/^[a-f0-9]{40}$/),
    } }]);
    await catalog.createPath(training, definition);
    await catalog.createPath(training, { ...definition, modules: [...definition.modules].reverse() });
    expect(sent[1]?.call.idempotencyKey).toBe(sent[0]?.call.idempotencyKey);
    expect(sent[2]?.call.idempotencyKey).not.toBe(sent[0]?.call.idempotencyKey);
  });

  it('refuses other profiles, disabled creation and invalid modules before contacting Learning', async () => {
    for (const actor of [session('employee'), session('manager'), session('finance'), session('training', [])]) {
      expect((await catalog.createPath(actor, definition)).outcome).toBe('rejected');
    }
    for (const input of [
      { ...definition, title: ' ' },
      { ...definition, modules: [...definition.modules, ...definition.modules] },
      { ...definition, modules: [{ courseId: 'C1', mandatory: false }] },
      { ...definition, modules: [{ courseId: '..', mandatory: true }] },
    ]) expect((await catalog.createPath(session('training'), input)).outcome).toBe('rejected');
    expect(sent).toHaveLength(0);
  });

  it('reports an inactive course refusal without claiming the path was created', async () => {
    answer = { outcome: 'rejected', status: 409, body: { detail: 'Every module must be an active course.' } };
    const result = await catalog.createPath(session('training'), definition);
    expect(result.outcome).toBe('rejected');
    expect(result.payload).toMatchObject({ status: 409, detail: answer.body.detail });
    expect(result.payload).not.toHaveProperty('done');
  });

  it('scopes catalogue reads to the user and includes the path revision', async () => {
    readAnswer = { ...readAnswer, data: { page: 0, totalPages: 1, totalItems: 1, items: [
      { pathId: 'LP001', title: 'Onboarding', revision: 3, available: true, modules: [] },
    ] } };
    const result = await catalog.listPaths(session('manager', ['list_learning_paths']), { personId: BRUNO, query: 'A & B' });
    expect(result.payload).toMatchObject({ items: [{ pathId: 'LP001', revision: 3 }] });
    expect(reads).toEqual(['/api/learning/paths/catalogue?page=0&size=5&q=A+%26+B&personId=' + BRUNO]);
    expect((await catalog.listPaths(session('employee', ['list_learning_paths']), {})).outcome).toBe('rejected');
    expect(reads).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it('assigns the whole path with a relative deadline and reports an existing assignment', async () => {
    answer = { ...answer, data: { created: false, personId: BRUNO, targetDate: '2027-01-03' } };
    const result = await catalog.assignPath(session('manager'), { pathId: 'LP001', revision: 3, personId: BRUNO, daysFromToday: 30 });
    expect(sent).toEqual([{ method: 'POST', call: { token: TOKEN, path: '/api/learning/paths/LP001/assignments',
      body: { revision: 3, personId: BRUNO, targetDate: '2027-01-13' } } }]);
    expect(result.payload).toMatchObject({ created: false, targetDate: '2027-01-03' });
  });

  it('rejects unauthorized and incomplete requests without writing', async () => {
    const input = { pathId: 'LP001', revision: 0, personId: BRUNO };
    expect((await catalog.assignPath(session('employee'), { ...input, daysFromToday: 1 })).outcome).toBe('rejected');
    expect((await catalog.assignPath(session('manager', []), { ...input, daysFromToday: 1 })).outcome).toBe('rejected');
    expect((await catalog.assignPath(session('training'), input)).outcome).toBe('rejected');
    expect(sent).toHaveLength(0);
  });
});

describe('mark_notifications_read', () => {
  it('marks every unread notification when no ids are given and reports how many', async () => {
    answer = { outcome: 'success', status: 200, body: { done: true }, data: { marked: 7 } };

    const result = await selfService.markNotificationsRead(session('finance'));

    expect(result).toEqual({ outcome: 'success', payload: { done: true, action: 'mark_notifications_read', target: 'all', marked: 7 }, count: 1 });
    expect(sent).toEqual([{ method: 'POST', call: { path: '/api/learning/notifications/read', token: TOKEN, body: {} } }]);
  });

  it('marks only the listed notifications', async () => {
    await selfService.markNotificationsRead(session('employee'), [ANA]);

    expect(sent[0]?.call.body).toEqual({ notificationIds: [ANA] });
  });
});

describe('request_training', () => {
  it('sends the request with the justification of the person and returns the request id', async () => {
    answer = { outcome: 'success', status: 201, body: { done: true }, data: { id: 'REQ-ABCDEFGH', stage: 'MANAGER', state: 'PENDING', person: 'Ana' } };

    const result = await selfService.requestTraining(session('employee'), { courseId: 'C00175', justification: '  Needed for my role.  ' });

    expect(result.payload).toEqual({ done: true, action: 'request_training', target: 'C00175', id: 'REQ-ABCDEFGH', stage: 'MANAGER', state: 'PENDING' });
    expect(sent[0]?.call).toEqual({ path: '/api/learning/requests', token: TOKEN, body: { courseId: 'C00175', justification: 'Needed for my role.' } });
  });

  it('refuses a blank justification or an unsafe course id without calling Lighthouse', async () => {
    expect((await selfService.requestTraining(session('employee'), { courseId: 'C00175', justification: '   ' })).outcome).toBe('rejected');
    expect((await selfService.requestTraining(session('employee'), { courseId: '..', justification: 'Why' })).outcome).toBe('rejected');
    expect(sent).toHaveLength(0);
  });
});

describe('register_certification', () => {
  const certificate = { name: 'AWS', issuer: 'Amazon', obtainedDate: '2026-01-10', expirationDate: '2029-01-10', roleRelevant: true, evidenceReference: 'AWS-123' };

  it('registers the certification with its evidence reference', async () => {
    answer = { outcome: 'success', status: 201, body: { done: true }, data: { id: 'CRT-ABCDEFGH', state: 'PENDING_VALIDATION' } };

    const result = await selfService.registerCertification(session('manager'), certificate);

    expect(result.payload).toEqual({ done: true, action: 'register_certification', target: 'AWS', id: 'CRT-ABCDEFGH', state: 'PENDING_VALIDATION' });
    expect(sent[0]?.call.body).toEqual({ ...certificate, paid: false });
  });

  it('refuses dates in the wrong order and a paid certification without cost', async () => {
    expect((await selfService.registerCertification(session('employee'), { ...certificate, expirationDate: '2025-01-01' })).outcome).toBe('rejected');
    expect((await selfService.registerCertification(session('employee'), { ...certificate, paid: true })).outcome).toBe('rejected');
    expect(sent).toHaveLength(0);
  });
});

describe('update_course', () => {
  it('changes only the named fields and keeps the rest of the current course with its version', async () => {
    answer = { outcome: 'success', status: 200, body: { done: true }, data: { ...COURSE, costEur: 950, version: 4 } };

    const result = await catalog.updateCourse(session('training'), { courseId: 'DEMO-PAID-01', costEur: 950 });

    expect(reads).toEqual(['/api/learning/catalog/DEMO-PAID-01']);
    expect(sent).toEqual([{
      method: 'PUT',
      call: {
        path: '/api/learning/catalog/DEMO-PAID-01',
        token: TOKEN,
        body: {
          title: COURSE.title,
          provider: COURSE.provider,
          providerContentId: COURSE.providerContentId,
          category: COURSE.category,
          durationHours: COURSE.durationHours,
          costEur: 950,
          active: true,
          externalUrl: COURSE.url,
          description: COURSE.description,
          expectedVersion: 3,
        },
      },
    }]);
    expect(result.payload).toEqual({ done: true, action: 'update_course', target: 'DEMO-PAID-01', changed: ['costEur'], version: 4 });
  });

  it('needs at least one change and passes back a course Lighthouse does not show', async () => {
    expect((await catalog.updateCourse(session('training'), { courseId: 'DEMO-PAID-01' })).outcome).toBe('rejected');
    readAnswer = { outcome: 'rejected', status: 404, body: { title: 'Not Found' } };
    const missing = await catalog.updateCourse(session('training'), { courseId: 'NOPE-1', title: 'New' });
    expect(missing).toEqual({ outcome: 'rejected', payload: { error: 'Lighthouse refused the action', status: 404, title: 'Not Found' }, count: 0 });
    expect(sent).toHaveLength(0);
  });

  it('is never offered to people outside Training even when the model calls it', async () => {
    const result = await catalog.updateCourse(session('manager'), { courseId: 'DEMO-PAID-01', costEur: 1 });

    expect(result).toEqual({ outcome: 'rejected', payload: { error: 'Action disabled for this profile' }, count: 0 });
    expect(reads).toHaveLength(0);
  });
});

describe('course catalogue', () => {
  it('creates a course and deactivates one', async () => {
    const course = { courseId: 'NEW-1', title: 'New course', costEur: 0, active: false };
    await catalog.createCourse(session('training'), course);
    await catalog.deactivateCourse(session('training'), 'NEW-1');

    expect(sent.map((entry) => [entry.method, entry.call.path, entry.call.body])).toEqual([
      ['POST', '/api/learning/catalog', course],
      ['POST', '/api/learning/catalog/NEW-1/deactivate', {}],
    ]);
  });

  it('assigns a course and reports how many were created and already assigned', async () => {
    answer = { outcome: 'success', status: 200, body: { done: true }, data: { created: [{}, {}], skippedPersonIds: [CARLA] } };

    const result = await catalog.assignCourse(session('manager'), { courseId: 'C00175', personIds: [ANA, BRUNO, CARLA], type: 'MANDATORY', targetDate: '2027-01-31' });

    expect(sent[0]?.call.body).toEqual({ courseId: 'C00175', personIds: [ANA, BRUNO, CARLA], type: 'MANDATORY', targetDate: '2027-01-31' });
    expect(result.payload).toEqual({ done: true, action: 'assign_course', target: 'C00175', created: 2, alreadyAssigned: 1 });
  });

  it('needs a target date for a mandatory assignment', async () => {
    const result = await catalog.assignCourse(session('training'), { courseId: 'C00175', personIds: [ANA], type: 'MANDATORY' });

    expect(result.outcome).toBe('rejected');
    expect(sent).toHaveLength(0);
  });
});

describe('settings', () => {
  it('sets the notification frequency of Training', async () => {
    answer = { outcome: 'success', status: 200, body: { done: true }, data: { transitionFrequency: 'DAILY' } };

    const result = await settings.updateNotificationSettings(session('training'), 'DAILY');

    expect(sent).toEqual([{ method: 'PUT', call: { path: '/api/learning/notification-settings', token: TOKEN, body: { transitionFrequency: 'DAILY' } } }]);
    expect(result.payload).toEqual({ done: true, action: 'update_notification_settings', target: 'DAILY', transitionFrequency: 'DAILY' });
  });

  it('adds and removes approvers of one stage and keeps the other stage as it was', async () => {
    readAnswer = { outcome: 'success', status: 200, body: { done: true }, data: { training: [ANA], finance: [BRUNO, CARLA] } };

    const result = await settings.setApprovers(session('training'), { stage: 'FINANCE', add: [ANA], remove: [BRUNO] });

    expect(reads).toEqual(['/api/learning/approvers']);
    expect(sent).toEqual([{ method: 'PUT', call: { path: '/api/learning/approvers', token: TOKEN, body: { training: [ANA], finance: [CARLA, ANA] } } }]);
    expect(result.payload).toEqual({ done: true, action: 'set_approvers', target: 'FINANCE', stage: 'FINANCE', approvers: 2 });
  });

  it('refuses an empty or contradictory approver change', async () => {
    expect((await settings.setApprovers(session('training'), { stage: 'TRAINING', add: [], remove: [] })).outcome).toBe('rejected');
    expect((await settings.setApprovers(session('training'), { stage: 'TRAINING', add: [ANA], remove: [ANA] })).outcome).toBe('rejected');
    expect(reads).toHaveLength(0);
  });
});
