import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import type { ChartRequest } from '../../src/mcp/charts/chart-spec.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { McpDatabase } from '../../src/mcp/mcp-database.js';
import type { SchemaCatalog } from '../../src/mcp/schema-catalog.js';
import { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import type { ReportService } from '../../src/reports/report.service.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';

const MAX_TOOL_CALLS = 12;
const logger = { info: () => undefined } as unknown as StructuredLogger;
const catalog = {} as SchemaCatalog;
const reports = {} as ReportService;

function person(email: string, role: Role): UserContext {
  return { subject: `subject-${email}`, username: email, email, role };
}

function policy(tools: RolePolicy['tools']): RolePolicy {
  return { enabled: true, skills: [], model: 'auto', prompt: '', tools, sections: TEST_SECTIONS };
}

function session(user: UserContext = person('u@example.test', 'training'), rolePolicy?: RolePolicy): InvestigationSession {
  return new InvestigationSession('investigation', user, Number.MAX_SAFE_INTEGER, MAX_TOOL_CALLS, rolePolicy);
}

function chartRequest(changes: Partial<ChartRequest> = {}): ChartRequest {
  return {
    sql: 'select business_unit as unit, count(*) as total from analytics.training_requests group by 1',
    type: 'bar',
    title: 'Requests by unit',
    unit: 'count',
    fields: { category: 'unit', value: 'total' },
    ...changes,
  };
}

function fakeTools(executed: { count: number }, rows: Record<string, unknown>[] = [{ unit: 'Sales', total: '2' }]): InvestigationTools {
  const executor = {
    run: async () => {
      executed.count += 1;
      return { rows, truncated: false };
    },
  } as unknown as ScopedQueryExecutor;
  return new InvestigationTools(new SqlGuard(), executor, catalog, logger, reports);
}

describe('build_chart', () => {
  it('stores the chart in the investigation and returns its marker and a preview', async () => {
    const current = session();

    const result = await fakeTools({ count: 0 }).buildChart(current, chartRequest());

    expect(result).toEqual({
      outcome: 'success',
      payload: { marker: '[[chart:c1]]', rows: 1, truncated: false, preview: [{ unit: 'Sales', total: 2 }] },
      count: 1,
    });
    expect(current.charts).toEqual([
      { id: 'c1', type: 'bar', title: 'Requests by unit', unit: 'count', x: 'unit', y: ['total'], rows: [{ unit: 'Sales', total: 2 }], truncated: false },
    ]);
    expect(current.toolCalls.map(({ tool, outcome, rows }) => ({ tool, outcome, rows }))).toEqual([{ tool: 'build_chart', outcome: 'success', rows: 1 }]);
  });

  it('refuses SQL the guard rejects without running it', async () => {
    const executed = { count: 0 };
    const current = session();

    const result = await fakeTools(executed).buildChart(current, chartRequest({ sql: 'delete from analytics.training_requests' }));

    expect(result.outcome).toBe('rejected');
    expect(result.payload.error).toBe('The SQL was refused');
    expect(executed.count).toBe(0);
    expect(current.charts).toEqual([]);
  });

  it('refuses a result that does not fit the chart and stores nothing', async () => {
    const current = session();

    const result = await fakeTools({ count: 0 }).buildChart(current, chartRequest({ fields: { category: 'bu', value: 'total' } }));

    expect(result).toEqual({ outcome: 'rejected', payload: { error: 'The result has no column for category=bu; its columns are unit, total' }, count: 0 });
    expect(current.charts).toEqual([]);
  });

  it('holds at most six charts per answer and stops running queries after that', async () => {
    const executed = { count: 0 };
    const current = session();
    const subject = fakeTools(executed);
    for (let chart = 0; chart < 6; chart += 1) await subject.buildChart(current, chartRequest());

    const seventh = await subject.buildChart(current, chartRequest());

    expect(seventh.payload.error).toBe('An answer holds at most 6 charts');
    expect(current.charts.map((chart) => chart.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    expect(executed.count).toBe(6);
  });

  it('is refused when the role policy does not include it', async () => {
    const executed = { count: 0 };
    const current = session(undefined, policy(['list_views', 'run_sql']));

    const result = await fakeTools(executed).buildChart(current, chartRequest());

    expect(result.payload.error).toBe('Tool disabled for this profile');
    expect(executed.count).toBe(0);
  });
});

describe('build_chart over the scoped views', () => {
  let fixture: FixtureDatabase;
  let database: McpDatabase;
  let tools: InvestigationTools;

  beforeAll(async () => {
    fixture = await FixtureDatabase.start();
    const capture = new LogCapture();
    database = fixture.mcpDatabase(capture.logger);
    tools = new InvestigationTools(new SqlGuard(), new ScopedQueryExecutor(database, capture.logger), catalog, capture.logger, reports);
  });

  afterAll(async () => {
    await database.onModuleDestroy();
    await fixture.stop();
  });

  it('charts only the rows each manager may see, with counts as numbers', async () => {
    const request = chartRequest({
      sql: 'select person_email as person, count(*) as total from analytics.team_obligations group by 1 order by 1',
      fields: { category: 'person', value: 'total' },
    });
    const first = session(person('manager.one@example.test', 'manager'));
    const second = session(person('manager.two@example.test', 'manager'));

    await tools.buildChart(first, request);
    await tools.buildChart(second, request);

    expect(first.charts[0]?.rows).toEqual([
      { person: 'report.a@example.test', total: 2 },
      { person: 'report.b@example.test', total: 2 },
    ]);
    expect(second.charts[0]?.rows).toEqual([
      { person: 'report.c@example.test', total: 2 },
      { person: 'report.d@example.test', total: 2 },
    ]);
  });
});
