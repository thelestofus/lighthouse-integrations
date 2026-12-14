import { describe, expect, it } from 'vitest';
import type { DataFreshness } from '../../src/ai/data-freshness.js';
import type { ScopedRows } from '../../src/mcp/investigation-tools.js';
import type { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { SchemaCatalog } from '../../src/mcp/schema-catalog.js';
import { REPORTS } from '../../src/reports/report-catalogue.js';
import { ReportService, type RowSource } from '../../src/reports/report.service.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';

const guard = new SqlGuard();
const executor = {} as ScopedQueryExecutor;

function person(role: Role): UserContext {
  return { subject: `subject-${role}`, username: role, email: `${role}@example.test`, role };
}

function service(capture: LogCapture, dataAsOf: string | null = '2030-06-01T08:00:00.000Z'): ReportService {
  const freshness = { read: async () => dataAsOf } as unknown as DataFreshness;
  return new ReportService(guard, executor, freshness, new FakeClock(new Date('2031-03-15T10:00:00Z')), capture.logger);
}

function recording(rows: (sql: string) => Record<string, unknown>[] = () => []): { source: RowSource; queries: string[] } {
  const queries: string[] = [];
  return {
    queries,
    source: async (sql): Promise<ScopedRows> => {
      queries.push(sql);
      return { rows: rows(sql), truncated: false };
    },
  };
}

describe('report service', () => {
  it('writes every catalogue query so the SQL guard accepts it for every period shape', () => {
    const periods = ['true', "(request_date >= '2026-01-01'::date and request_date < '2026-02-01'::date)"];
    const refused = REPORTS.flatMap((report) =>
      report.charts.flatMap((chart) =>
        periods.flatMap((period) => {
          const validation = guard.validate(chart.sql(chart.date === undefined ? 'true' : period.replaceAll('request_date', chart.date.column)));
          return validation.valid ? [] : [`${report.id}.${chart.id}: ${validation.reasons.join('; ')}`];
        }),
      ),
    );

    expect(refused).toEqual([]);
  });

  it('keeps the catalogue within the six charts an answer can hold and gives every chart a unique id', () => {
    const ids = REPORTS.flatMap((report) => report.charts.map((chart) => chart.id));

    expect(Math.max(...REPORTS.map((report) => report.charts.length))).toBeLessThanOrEqual(6);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(REPORTS.map((report) => report.id)).size).toBe(REPORTS.length);
  });

  it('inserts the period as date literals on the date column of each chart', async () => {
    const { source, queries } = recording();

    await service(new LogCapture()).build(person('finance'), 'finance_spend', { from: '2026-01-01', to: '2026-03-31' }, { source });

    expect(queries).toHaveLength(4);
    for (const sql of queries) expect(sql).toContain("(request_date >= '2026-01-01'::date and request_date < '2026-04-01'::date)");
  });

  it('limits month series to the last 24 months of the data date and leaves other charts unfiltered without a period', async () => {
    const { source, queries } = recording();

    await service(new LogCapture()).build(person('training'), 'requests_pipeline', {}, { source });

    expect(queries.filter((sql) => sql.includes('::date'))).toEqual([
      "select to_char(request_date, 'YYYY-MM') as month, state, count(*) as requests from analytics.training_requests where (request_date >= '2028-07-01'::date and request_date < '2030-06-02'::date) group by 1, 2 order by 1, 2",
    ]);
    expect(queries[0]).toContain('from analytics.training_requests where true)');
  });

  it('anchors the default window on the clock date when there is no data date', async () => {
    const { source, queries } = recording();

    const build = await service(new LogCapture(), null).build(person('employee'), 'my_progress', {}, { source });

    expect(build).toMatchObject({ report: { dataAsOf: null, from: null, to: null, charts: [] } });
    expect(queries.find((sql) => sql.includes('o.deadline'))).toContain("(o.deadline >= '2029-04-01'::date and o.deadline < '2032-04-01'::date)");
  });

  it('runs the queries of a report one after the other', async () => {
    let running = 0;
    let most = 0;
    const source: RowSource = async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      return { rows: [], truncated: false };
    };

    await service(new LogCapture()).build(person('training'), 'requests_pipeline', {}, { source });

    expect(most).toBe(1);
  });

  it('stops querying once the capacity is reached and lists the other charts as skipped', async () => {
    const { source, queries } = recording(() => [{ label: 'People', value: '3', business_unit: 'ops', state: 'COMPLIANT', people: '3' }]);

    const build = await service(new LogCapture()).build(person('training'), 'compliance_overview', {}, { source, capacity: 2 });

    expect(queries).toHaveLength(2);
    expect(build).toMatchObject({
      report: {
        charts: [{ id: 'compliance_headline' }, { id: 'people_by_unit_state' }],
        skipped: ['Employee compliance rate by business unit', 'Courses with the most overdue obligations', 'Open obligations by deadline month'],
      },
    });
  });

  it('leaves out and logs a chart its rows do not fit instead of failing the report', async () => {
    const capture = new LogCapture();
    const { source } = recording((sql) => (sql.includes('analytics.certifications where') ? [{ month: '2030-06', certifications: '2' }] : [{ unexpected: 1 }]));

    const build = await service(capture).build(person('employee'), 'certifications', {}, { source });

    expect(build).toMatchObject({ report: { charts: [{ id: 'expiring_by_month', rows: [{ month: '2030-06', certifications: 2 }] }] } });
    expect(capture.byOperation('reports.chart')).toEqual([
      expect.objectContaining({ level: 'error', outcome: 'refused', report: 'certifications', chart: 'certifications_by_status', reason: 'The result has no column for category=status, value=certifications; its columns are unexpected' }),
      expect.objectContaining({ level: 'error', outcome: 'refused', report: 'certifications', chart: 'role_relevance' }),
    ]);
  });

  it('refuses an invalid period and a report the role is not offered before running any query', async () => {
    const { source, queries } = recording();
    const reports = service(new LogCapture());

    expect(await reports.build(person('training'), 'requests_pipeline', { from: '2026-02-30' }, { source })).toEqual({ invalid: 'from must be a real date in YYYY-MM-DD format' });
    expect(await reports.build(person('finance'), 'compliance_overview', {}, { source })).toEqual({ unknown: true });
    expect(await reports.build(person('employee'), 'unknown_report', {}, { source })).toEqual({ unknown: true });
    expect(queries).toEqual([]);
  });

  it('offers each role only its reports', () => {
    const reports = service(new LogCapture());

    expect(reports.offered('training').map((report) => report.id)).toEqual(['compliance_overview', 'requests_pipeline', 'learning_activity', 'catalogue', 'certifications', 'ifcam_history']);
    expect(reports.offered('manager').map((report) => report.id)).toEqual(['requests_pipeline', 'learning_activity', 'team_overview']);
    expect(reports.offered('finance').map((report) => report.id)).toEqual(['requests_pipeline', 'finance_spend']);
    expect(reports.offered('employee').map((report) => report.id)).toEqual(['requests_pipeline', 'learning_activity', 'certifications', 'my_progress']);
    expect(reports.offered('finance')[1]).toEqual({ id: 'finance_spend', title: 'Paid training spend', description: 'Paid requests by decision, month and business unit.' });
  });

  it('previews at most ten rows of each chart the tool builds', async () => {
    const capture = new LogCapture();
    const courses = Array.from({ length: 12 }, (_, index) => ({ course_title: `Course ${index + 1}`, overdue_obligations: String(20 - index) }));
    const rowsFor = { run: async (_user: UserContext, sql: string) => ({ rows: sql.includes('overdue_trainings') ? courses : [], truncated: false }) } as unknown as ScopedQueryExecutor;
    const freshness = { read: async () => '2030-06-01T08:00:00.000Z' } as unknown as DataFreshness;
    const reports = new ReportService(guard, rowsFor, freshness, new FakeClock(), capture.logger);
    const tools = new InvestigationTools(guard, rowsFor, {} as SchemaCatalog, capture.logger, reports);
    const current = new InvestigationSession('investigation', person('training'), Number.MAX_SAFE_INTEGER, 12);

    const result = await tools.buildReport(current, { report: 'compliance_overview' });

    expect(result.payload).toEqual({
      charts: [
        {
          marker: '[[chart:c1]]',
          title: 'Courses with the most overdue obligations',
          rows: 12,
          truncated: false,
          preview: courses.slice(0, 10).map((course) => ({ ...course, overdue_obligations: Number(course.overdue_obligations) })),
        },
      ],
      skipped: [],
    });
    expect(current.charts[0]?.rows).toHaveLength(12);
  });

  it('lists as skipped a built chart that no longer fits because another chart filled the answer meanwhile', async () => {
    const capture = new LogCapture();
    const current = new InvestigationSession('investigation', person('training'), Number.MAX_SAFE_INTEGER, 12);
    const filler = { type: 'bar', title: 'Earlier', unit: 'count', x: 'a', y: ['b'], rows: [{ a: 'x', b: 1 }], truncated: false } as const;
    for (let chart = 0; chart < 4; chart += 1) current.addChart(filler);
    const row = { label: 'People', value: '3', business_unit: 'ops', state: 'COMPLIANT', people: '3' };
    const rowsFor = {
      run: async () => {
        if (current.charts.length === 4) current.addChart(filler);
        return { rows: [row], truncated: false };
      },
    } as unknown as ScopedQueryExecutor;
    const freshness = { read: async () => null } as unknown as DataFreshness;
    const tools = new InvestigationTools(guard, rowsFor, {} as SchemaCatalog, capture.logger, new ReportService(guard, rowsFor, freshness, new FakeClock(), capture.logger));

    const result = await tools.buildReport(current, { report: 'compliance_overview' });

    expect(result.payload).toMatchObject({
      charts: [{ marker: '[[chart:c6]]', title: 'Compliance at a glance' }],
      skipped: ['People by business unit and state', 'Employee compliance rate by business unit', 'Courses with the most overdue obligations', 'Open obligations by deadline month'],
    });
    expect(current.charts.map((chart) => chart.title)).toEqual(['Earlier', 'Earlier', 'Earlier', 'Earlier', 'Earlier', 'Compliance at a glance']);
  });
});
