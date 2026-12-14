import { describe, expect, it, vi } from 'vitest';
import { fastPreview, selectPreview } from '../../src/ai/prompts/fast-preview.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { SchemaCatalog } from '../../src/mcp/schema-catalog.js';
import type { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import type { ReportService } from '../../src/reports/report.service.js';

const user = { subject: 's', username: 'test', email: 'test@example.test', role: 'training' as const };
const previous = { question: 'Quantos pedidos aguardam a Formação?', answer: 'Três.' };
const query = { view: 'training_requests', scope: 'Queue', sql: 'select id from analytics.training_requests', limit: 1 };

function setup() {
  const run = vi.fn().mockResolvedValue({ rows: [{ id: 'A' }, { id: 'B' }], truncated: false });
  const session = new InvestigationSession('demo', user, Number.MAX_SAFE_INTEGER, 1);
  const tools = new InvestigationTools(
    new SqlGuard(), { run } as unknown as ScopedQueryExecutor, {} as SchemaCatalog,
    { info: vi.fn() } as unknown as StructuredLogger, {} as ReportService,
  );
  return { run, session, tools };
}

describe('preloading live data without deciding the answer', () => {
  it('only reuses the topic of a standalone follow-up, never an old result', () => {
    const pick = (question: string) => selectPreview('training', { question, history: [previous] })?.view;
    expect(pick('me mostra quais')).toBe('training_requests');
    expect(pick('Which ones?')).toBe('training_requests');
    expect(pick('Me mostra quais cursos de Java posso fazer')).toBeUndefined();
    expect(pick('Quais certificações estão pendentes?')).toBe('certifications');
    expect(selectPreview('training', { question: 'Which ones?', history: [] })).toBeUndefined();
  });

  it('bounds the query, marks partial results and confirms only displayed rows', async () => {
    const { run, tools, session } = setup();
    const text = await fastPreview(session, tools, query);
    expect(run).toHaveBeenCalledWith(user, expect.stringContaining('LIMIT (2)'));
    expect(text).toContain('"truncated":true');
    expect(text).not.toContain('"B"');
    expect(session.returnedEvidence.confirm([{ label: 'Queue', view: query.view, rowIds: ['A', 'B'], sourceRefs: [] }]))
      .toEqual([{ label: 'Queue', view: query.view, rowIds: ['A'], sourceRefs: [] }]);
    expect(await fastPreview(session, tools, query)).toBe('');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each(['failed', 'empty', 'oversized'])('omits a %s preview without inventing evidence', async (kind) => {
    const { run, tools, session } = setup();
    if (kind === 'failed') run.mockRejectedValueOnce(new Error('unavailable'));
    else run.mockResolvedValueOnce({ rows: kind === 'empty' ? [] : [{ id: 'A', title: 'X'.repeat(9000) }], truncated: false });
    expect(await fastPreview(session, tools, query)).toBe('');
    expect(session.returnedEvidence.confirm([{ label: 'Queue', view: query.view, rowIds: ['A'], sourceRefs: [] }])).toEqual([]);
  });
});
