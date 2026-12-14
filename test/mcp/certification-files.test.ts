import { describe, expect, it, vi } from 'vitest';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import { ActionRunner } from '../../src/mcp/action-runner.js';
import { CertificationFiles } from '../../src/mcp/certification-files.js';
import type { ComplianceClient } from '../../src/mcp/compliance-client.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import type { LearningClient, LearningResult } from '../../src/mcp/learning-client.js';
import type { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role } from '../../src/platform/auth/user-context.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';

const details = { person: 'Alex Só', issuer: 'School', name: 'Data 101', obtained: '2025-01-01', expires: '2027-01-01' };

function setup(role: Role = 'training', tools: RolePolicy['tools'] = ['review_certification_files'], token = 'token') {
  const policy: RolePolicy = { enabled: true, model: 'auto', prompt: '', sections: TEST_SECTIONS, skills: [], tools };
  const user = { role, subject: 's', username: 'u', email: 'u@example.test' };
  const session = new InvestigationSession('i', user, Number.MAX_SAFE_INTEGER, 10, policy, token || undefined);
  const rows = ['A', 'B', 'C', 'D'].map((id) => ({
    ...details, id, source_ref: 'row-' + id, has_evidence_file: id !== 'C', has_evidence_reference: id === 'C',
  }));
  const run = vi.fn(async () => ({ rows, truncated: false }));
  const get = vi.fn(async (): Promise<LearningResult> => ({ outcome: 'success', status: 200, body: {}, data: { ...details, person: 'Alex So' } }));
  const runner = new ActionRunner(new SqlGuard(), { run } as unknown as ScopedQueryExecutor,
    { get, configured: true } as unknown as LearningClient, new LogCapture().logger, {} as ComplianceClient);
  return { get, run, session, review: (ids: string[]) => new CertificationFiles(runner).review(session, ids) };
}

describe('certification file review', () => {
  it('compares actual uploads, deduplicates IDs and never reads a reference or an out-of-scope document', async () => {
    const { get, review, session } = setup();
    get.mockResolvedValueOnce({ outcome: 'success', status: 200, body: {}, data: { ...details, issuer: null, name: 'Data 102', expires: '2028-01-01' } });
    const result = await review(['A', 'B', 'A', 'C', 'X']);
    expect(result.payload.results).toEqual([
      { id: 'A', status: 'needs_review', missing: ['issuer'], mismatches: ['name', 'expires'] },
      { id: 'B', status: 'fields_match', missing: [], mismatches: [] },
      { id: 'C', status: 'reference_only' },
      { id: 'X', status: 'unavailable' },
    ]);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith('/api/learning/certifications/A/document-reading?language=en', 'token', 30000);
    expect(session.returnedEvidence.confirm([{ label: 'Files', view: 'certifications', rowIds: ['A', 'X'], sourceRefs: [] }])[0]?.sourceRefs).toEqual(['row-A']);
    expect(JSON.stringify(result.payload)).not.toContain('Alex');
  });

  it('distinguishes a missing object, an empty reading and a failed service in one batch', async () => {
    const { get, review } = setup();
    get.mockResolvedValueOnce({ outcome: 'failed', status: 502, body: { type: 'https://lighthouse.local/problems/evidence-missing' } })
      .mockResolvedValueOnce({ outcome: 'success', status: 200, body: {}, data: { person: null, issuer: null, name: null, obtained: null, expires: null } })
      .mockRejectedValueOnce(new Error('timeout'));
    expect((await review(['A', 'B', 'D'])).payload.results).toMatchObject([
      { id: 'A', status: 'file_missing_from_storage' }, { id: 'B', status: 'no_fields_read' }, { id: 'D', status: 'reading_unavailable' },
    ]);
  });

  it('rejects invalid IDs, missing credentials, disabled policies and other profiles before querying data', async () => {
    for (const api of [setup('manager'), setup('employee'), setup('finance'), setup('training', []), setup('training', undefined, '')]) {
      expect((await api.review(['A'])).outcome).toBe('rejected');
      expect(api.run).not.toHaveBeenCalled();
    }
    const api = setup();
    for (const ids of [[], ['../x'], Array(11).fill('A')]) expect((await api.review(ids)).outcome).toBe('rejected');
    expect(api.get).not.toHaveBeenCalled();
  });
});
