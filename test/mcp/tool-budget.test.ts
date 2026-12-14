import { describe, expect, it } from 'vitest';
import { QueryRunner, InvestigationAbortedError } from '../../src/ai/deterministic/query-runner.js';
import { PROPOSAL_TOOL_CALLS, InvestigationSession } from '../../src/mcp/investigation-session.js';
import { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { SchemaCatalog } from '../../src/mcp/schema-catalog.js';
import type { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import type { ReportService } from '../../src/reports/report.service.js';

const MAX_TOOL_CALLS = 12;
const user = { subject: 's', username: 'u', email: 'u@example.test', role: 'employee' as const };

function session(): InvestigationSession {
  return new InvestigationSession('investigation', user, Number.MAX_SAFE_INTEGER, MAX_TOOL_CALLS);
}

function tools(executed: { count: number }): InvestigationTools {
  const catalog = {
    listViews: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      executed.count += 1;
      return [];
    },
  } as unknown as SchemaCatalog;
  const executor = {
    run: async () => {
      executed.count += 1;
      return { rows: [{ id: 1, source_ref: 'ref-1' }], truncated: false };
    },
  } as unknown as ScopedQueryExecutor;
  const logger = { info: () => undefined } as unknown as StructuredLogger;
  return new InvestigationTools(new SqlGuard(), executor, catalog, logger, {} as ReportService);
}

describe('tool call budget', () => {
  it('lets only the budget through when many calls start at once', async () => {
    const executed = { count: 0 };
    const current = session();

    const results = await Promise.all(Array.from({ length: 40 }, () => tools(executed).listViews(current)));

    expect(results.filter((result) => result.outcome === 'success')).toHaveLength(MAX_TOOL_CALLS);
    expect(results.filter((result) => result.outcome === 'rejected')).toHaveLength(40 - MAX_TOOL_CALLS);
    expect(executed.count).toBe(MAX_TOOL_CALLS);
  });

  it('keeps a separate budget for building the action proposal', async () => {
    const executed = { count: 0 };
    const current = session();
    const subject = tools(executed);
    for (let call = 0; call < MAX_TOOL_CALLS; call += 1) await subject.listViews(current);

    const refused = await subject.listViews(current);
    current.grantProposalBudget();
    const granted = await Promise.all(
      Array.from({ length: PROPOSAL_TOOL_CALLS + 1 }, () => subject.listViews(current)),
    );

    expect(refused.outcome).toBe('rejected');
    expect(granted.map((result) => result.outcome)).toEqual(['success', 'success', 'rejected']);
  });

  it('refuses calls on a closed session', async () => {
    const executed = { count: 0 };
    const current = session();
    current.close();

    const result = await tools(executed).runSql(current, 'select 1 from analytics.people');

    expect(result.outcome).toBe('rejected');
    expect(executed.count).toBe(0);
  });

  it('remembers only the views and ids that scoped calls returned', async () => {
    const current = session();

    await tools({ count: 0 }).runSql(current, 'select id, source_ref from analytics.obligations');

    expect(
      current.returnedEvidence.confirm([
        { label: 'a', view: 'obligations', rowIds: ['1', '2'], sourceRefs: ['ref-1', 'ref-2'] },
        { label: 'b', view: 'people', rowIds: ['1'], sourceRefs: [] },
        { label: 'c', view: 'obligations', rowIds: ['3'], sourceRefs: [] },
      ]),
    ).toEqual([{ label: 'a', view: 'obligations', rowIds: ['1'], sourceRefs: ['ref-1'] }]);
  });

  it('stops issuing queries once the investigation is aborted', async () => {
    const executed = { count: 0 };
    const controller = new AbortController();
    const runner = new QueryRunner(tools(executed), session(), controller.signal);

    await runner.rows('select id from analytics.obligations');
    controller.abort();

    await expect(runner.rows('select id from analytics.obligations')).rejects.toBeInstanceOf(
      InvestigationAbortedError,
    );
    expect(executed.count).toBe(1);
  });
});
