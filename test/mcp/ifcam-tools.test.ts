import { describe, expect, it, vi } from 'vitest';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import { ActionRunner } from '../../src/mcp/action-runner.js';
import type { ComplianceClient } from '../../src/mcp/compliance-client.js';
import { IfcamTools } from '../../src/mcp/ifcam-tools.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import type { LearningClient, LearningResult } from '../../src/mcp/learning-client.js';
import type { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role } from '../../src/platform/auth/user-context.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';

const baseline = '00000000-0000-0000-0000-000000000001';
const scenario = '00000000-0000-0000-0000-000000000002';
const current = {
  id: '550e8400-e29b-41d4-a716-446655440000', scenarioId: scenario, referenceDate: '2026-12-10', status: 'COMPLETED',
  createdAt: '2026-12-14T12:00:00Z', kept: 100, added: 5, removed: 1, exceptions: 2, fieldChanges: 3, quarantined: 1,
  modifiedRecords: 2, changesByField: { title: 3 }, causes: { HR_REFRESH: 3 }, createdBy: 'private',
};
const previous = { ...current, id: '550e8400-e29b-41d4-a716-446655440001', added: 3, createdAt: '2026-12-13T12:00:00Z' };
const other = { ...previous, id: '550e8400-e29b-41d4-a716-446655440002', scenarioId: baseline };
const details = { summary: current, exceptionList: [{ code: 'MANAGER_CYCLE', externalId: 'private' }, { code: 'MANAGER_CYCLE' }] };
const syncs = '/api/compliance/ifcam/syncs';
const tools: RolePolicy['tools'] = ['run_ifcam_sync', 'get_ifcam_sync'];

function session(role: Role = 'training', allowed = tools, scenarioId = scenario, token = true) {
  const policy: RolePolicy = { enabled: true, model: 'auto', prompt: '', sections: TEST_SECTIONS, skills: [], tools: allowed };
  const user = { role, subject: 's', username: 'u', email: 'u@example.test', ...(scenarioId ? { scenarioId } : {}) };
  return new InvestigationSession('i', user, Number.MAX_SAFE_INTEGER, 10, policy, token ? 'user-token' : undefined);
}

function ok(data: unknown): LearningResult {
  return { outcome: 'success', status: 200, body: {}, data };
}

function setup(configured = true) {
  const post = vi.fn(async () => ok(current));
  const get = vi.fn(async (path: string) => path.includes('?') ? ok({ items: [current, other, previous], totalPages: 1 }) : ok(details));
  const compliance = { get, post, configured } as unknown as ComplianceClient;
  const runner = new ActionRunner(new SqlGuard(), {} as ScopedQueryExecutor, { configured: false } as LearningClient, new LogCapture().logger, compliance);
  return { get, post, api: new IfcamTools(runner, compliance) };
}

describe('IFCAM sync tools', () => {
  it('runs once for concurrent calls and anchors the result to the returned id and scenario', async () => {
    const { api, get, post } = setup();
    const actor = session();
    const newer = { ...current, id: '550e8400-e29b-41d4-a716-446655440003' };
    get.mockResolvedValueOnce(ok({ totalPages: 1, items: [newer, current, other, previous] }));
    const [one, two] = await Promise.all([api.run(actor), api.run(actor)]);
    expect(one).toEqual(two);
    expect(post).toHaveBeenCalledExactlyOnceWith(syncs, 'user-token', { scenarioId: scenario });
    expect(get).toHaveBeenCalledWith(syncs + '/' + current.id, 'user-token');
    expect(one.payload).toMatchObject({ done: true, current: { id: current.id }, previous: { added: 3 }, exceptionsByCode: { MANAGER_CYCLE: 2 } });
    expect(actor.ifcamSync?.executed).toBe(true);
    expect(JSON.stringify(one.payload)).not.toContain('private');
  });

  it('reads a previous page for comparison and never posts for downloads', async () => {
    const { api, get, post } = setup();
    get.mockResolvedValueOnce(ok({ totalPages: 2, items: [other, current] })).mockResolvedValueOnce(ok({ totalPages: 2, items: [previous] }));
    const result = await api.latest(session('training', ['get_ifcam_sync']));
    expect(result.payload).toMatchObject({ executed: false, previous: { id: previous.id }, downloads: ['directory.csv', 'change-report.csv'] });
    expect(result.payload).not.toHaveProperty('done');
    expect(post).not.toHaveBeenCalled();
  });

  it('requires an enabled tool, an open Training session, a token and a configured Compliance client', async () => {
    const { api, get, post } = setup();
    const closed = session();
    closed.close();
    for (const actor of [session('manager'), session('finance'), session('employee'), session('training', []), session('training', tools, scenario, false), closed]) {
      expect((await api.run(actor)).outcome).toBe('rejected');
      expect((await api.latest(actor)).outcome).toBe('rejected');
    }
    expect((await api.run(session('training', ['get_ifcam_sync']))).outcome).toBe('rejected');
    expect((await setup(false).api.run(session())).outcome).toBe('rejected');
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps confirmed exports when history and details fail', async () => {
    const { api, get } = setup();
    get.mockRejectedValue(new Error('timeout'));
    const result = await api.run(session());
    expect(result.payload).toMatchObject({ done: true, current: { id: current.id }, previous: null, historyComplete: false, exceptionsByCode: null });
  });

  it('never retries or offers exports on an unconfirmed POST', async () => {
    const { api, post } = setup();
    const actor = session();
    post.mockRejectedValueOnce(new Error('timeout'));
    expect((await api.run(actor)).outcome).toBe('failed');
    expect((await api.run(actor)).outcome).toBe('failed');
    expect(post).toHaveBeenCalledTimes(1);
    expect(actor.ifcamSync).toBeUndefined();
  });

  it('distinguishes a first baseline run from a missing history or a refusal', async () => {
    const { api, get, post } = setup();
    const first = { ...other, exceptions: 0 };
    get.mockResolvedValue(ok({ items: [first], totalPages: 1 }));
    post.mockResolvedValueOnce(ok(first)).mockResolvedValueOnce({ outcome: 'rejected', status: 403, body: {} });
    expect((await api.run(session('training', tools, ''))).payload).toMatchObject({ previous: null, historyComplete: true, exceptionsByCode: {} });
    expect(post).toHaveBeenCalledWith(syncs, 'user-token', { scenarioId: baseline });
    expect((await api.latest(session())).outcome).toBe('rejected');
    expect((await api.run(session())).outcome).toBe('rejected');
  });
});
