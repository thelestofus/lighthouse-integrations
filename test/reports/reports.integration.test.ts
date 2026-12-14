import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { progressOf } from '../../src/ai/investigation-progress.js';
import type { RolePolicy } from '../../src/ai/role-policy.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { McpDatabase } from '../../src/mcp/mcp-database.js';
import type { Chart } from '../../src/mcp/charts/chart-spec.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import { REPORTS } from '../../src/reports/report-catalogue.js';
import type { PeriodInput } from '../../src/reports/report-period.js';
import { ReportService, type BuiltReport } from '../../src/reports/report.service.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';
import { createTestApp } from '../support/test-app.js';
import { identityClaims, TokenFactory } from '../support/token-factory.js';

const PEOPLE: Readonly<Record<Role, string>> = {
  training: 'training.one@example.test',
  manager: 'manager.one@example.test',
  employee: 'report.a@example.test',
  finance: 'finance.one@example.test',
};
const DEFAULT_PERIOD: PeriodInput = {};
const RECENT_PERIOD: PeriodInput = { from: '2026-01-01', to: '2030-12-31' };
const ACTIVITY_PERIOD: PeriodInput = { from: '2020-01-01', to: '2020-12-31' };
const OFFERED = REPORTS.flatMap((report) => report.roles.map((role) => [report.id, role] as const));

const ALL_REQUEST_CHARTS = ['requests_headline', 'requests_by_stage', 'requests_by_unit_state', 'cost_by_unit', 'paid_split', 'requests_by_month'];
const PRESENT_BY_DEFAULT: Readonly<Record<string, readonly string[]>> = {
  'compliance_overview/training': ['compliance_headline', 'people_by_unit_state', 'rate_by_unit', 'overdue_courses', 'deadlines_by_month'],
  'requests_pipeline/training': ALL_REQUEST_CHARTS,
  'requests_pipeline/manager': ALL_REQUEST_CHARTS,
  'requests_pipeline/finance': ALL_REQUEST_CHARTS,
  'requests_pipeline/employee': ALL_REQUEST_CHARTS,
  'learning_activity/training': ['completions_by_platform', 'top_content', 'hours_by_platform_type'],
  'learning_activity/manager': ['completions_by_platform', 'top_content', 'hours_by_platform_type'],
  'learning_activity/employee': ['completions_by_platform', 'top_content', 'hours_by_platform_type'],
  'catalogue/training': ['catalogue_headline', 'courses_by_provider_category', 'courses_by_duration', 'duration_coverage'],
  'certifications/training': ['certifications_by_status', 'expiring_by_month', 'role_relevance'],
  'certifications/employee': ['certifications_by_status', 'expiring_by_month', 'role_relevance'],
  'ifcam_history/training': ['sync_runs', 'changes_by_field', 'changes_by_cause'],
  'team_overview/manager': ['team_headline', 'team_people_state', 'overdue_by_person', 'team_deadlines'],
  'finance_spend/finance': ['spend_headline', 'spend_by_month', 'spend_by_unit', 'requests_by_decision'],
  'my_progress/employee': ['my_headline', 'my_obligations_state', 'my_deadlines', 'my_hours_by_platform'],
};

function person(email: string, role: Role): UserContext {
  return { subject: `subject-${email}`, username: email, email, role };
}

function idsOf(report: BuiltReport): string[] {
  return report.charts.map((chart) => chart.id);
}

function rowsOf(report: BuiltReport, id: string): Chart['rows'] | undefined {
  return report.charts.find((chart) => chart.id === id)?.rows;
}

function policy(tools: RolePolicy['tools']): RolePolicy {
  return { enabled: true, skills: [], model: 'auto', prompt: '', tools, sections: TEST_SECTIONS };
}

describe('analytics reports over the fixture views', () => {
  let fixture: FixtureDatabase;
  let capture: LogCapture;
  let database: McpDatabase;
  let tokens: TokenFactory;
  let app: INestApplication;
  let reports: ReportService;
  let tools: InvestigationTools;

  beforeAll(async () => {
    fixture = await FixtureDatabase.startWithViews();
    capture = new LogCapture();
    database = fixture.mcpDatabase(capture.logger);
    tokens = await TokenFactory.create();
    app = await createTestApp(tokens, capture.logger, { database, clock: new FakeClock() });
    reports = app.get(ReportService);
    tools = app.get(InvestigationTools);
  });

  afterAll(async () => {
    await app.close();
    await fixture.stop();
  });

  beforeEach(() => {
    capture.reset();
  });

  async function built(email: string, role: Role, id: string, period: PeriodInput = DEFAULT_PERIOD): Promise<BuiltReport> {
    const build = await reports.build(person(email, role), id, period);
    if (!('report' in build)) throw new Error(`Report ${id} was not built: ${JSON.stringify(build)}`);
    return build.report;
  }

  describe('report service', () => {
    it.each(OFFERED)('builds %s for %s in every period without refusing a chart or returning an empty one', async (id, role) => {
      const order = REPORTS.find((report) => report.id === id)?.charts.map((chart) => chart.id) ?? [];
      for (const period of [DEFAULT_PERIOD, RECENT_PERIOD, ACTIVITY_PERIOD]) {
        const report = await built(PEOPLE[role], role, id, period);

        expect(report.charts.every((chart) => chart.rows.length > 0)).toBe(true);
        expect(idsOf(report)).toEqual(order.filter((chart) => idsOf(report).includes(chart)));
      }
      expect(capture.byOperation('reports.chart')).toEqual([]);
      expect(capture.byOperation('reports.build')).toHaveLength(3);
    });

    it.each(OFFERED)('shows every chart of %s for %s that the fixture has data for', async (id, role) => {
      const report = await built(PEOPLE[role], role, id);

      expect(idsOf(report)).toEqual(PRESENT_BY_DEFAULT[`${id}/${role}`]);
    });

    it('charts the 2020 activities in the month series when the period covers them', async () => {
      const training = await built(PEOPLE.training, 'training', 'learning_activity', ACTIVITY_PERIOD);
      const employee = await built(PEOPLE.employee, 'employee', 'my_progress', ACTIVITY_PERIOD);

      expect(rowsOf(training, 'hours_by_month')).toEqual([
        { month: '2020-01', provider: 'IFCAM', hours: 4 },
        { month: '2020-06', provider: 'IFCAM', hours: 2.5 },
      ]);
      expect(training.charts.find((chart) => chart.id === 'hours_by_month')).not.toHaveProperty('note');
      expect(rowsOf(employee, 'my_hours_by_month')).toEqual([{ month: '2020-01', hours: 4 }]);
    });

    it('returns the data date, the period asked and the headline numbers of the scope', async () => {
      const report = await built(PEOPLE.training, 'training', 'compliance_overview');

      expect({ ...report, charts: undefined }).toEqual({
        id: 'compliance_overview',
        title: 'Compliance overview',
        dataAsOf: '2030-06-01',
        from: null,
        to: null,
        charts: undefined,
        skipped: [],
      });
      expect(report.charts[0]).toEqual({
        id: 'compliance_headline',
        type: 'kpi',
        title: 'Compliance at a glance',
        unit: 'count',
        x: 'label',
        y: ['value'],
        rows: [
          { label: 'People', value: 7 },
          { label: 'Compliant', value: 4 },
          { label: 'At Risk', value: 1 },
          { label: 'Non-Compliant', value: 2 },
        ],
        truncated: false,
      });
      expect(report.charts[4]).toMatchObject({
        id: 'deadlines_by_month',
        note: 'From 24 months before to 12 months after the data date.',
        series: 'state',
        rows: [
          { month: '2030-05', state: 'DUE_SOON', obligations: 1 },
          { month: '2030-06', state: 'DUE_SOON', obligations: 1 },
          { month: '2031-01', state: 'OPEN', obligations: 1 },
        ],
      });
    });

    it('shows each manager only the requests and obligations of their own reports', async () => {
      const one = await built('manager.one@example.test', 'manager', 'team_overview');
      const two = await built('manager.two@example.test', 'manager', 'team_overview');
      const oneRequests = await built('manager.one@example.test', 'manager', 'requests_pipeline');
      const twoRequests = await built('manager.two@example.test', 'manager', 'requests_pipeline');

      expect(rowsOf(one, 'team_headline')).toEqual([
        { label: 'People', value: 2 },
        { label: 'Compliant', value: 0 },
        { label: 'At Risk', value: 1 },
        { label: 'Non-Compliant', value: 1 },
      ]);
      expect(rowsOf(one, 'overdue_by_person')).toEqual([{ person: 'Report A', overdue: 1 }]);
      expect(rowsOf(two, 'overdue_by_person')).toEqual([{ person: 'Report C', overdue: 1 }]);
      expect(rowsOf(two, 'team_people_state')).toEqual([{ state: 'NON_COMPLIANT', people: 1 }]);
      expect(rowsOf(oneRequests, 'requests_headline')?.[0]).toEqual({ label: 'Requests', value: 5 });
      expect(rowsOf(twoRequests, 'requests_headline')).toEqual([
        { label: 'Requests', value: 1 },
        { label: 'PENDING', value: 1 },
        { label: 'APPROVED', value: 0 },
        { label: 'IMPLEMENTED', value: 0 },
        { label: 'REJECTED', value: 0 },
      ]);
      expect(rowsOf(twoRequests, 'cost_by_unit')).toEqual([{ business_unit: 'ops', cost: 80 }]);
    });

    it('shows finance only the paid requests that reached the finance stage', async () => {
      const report = await built(PEOPLE.finance, 'finance', 'finance_spend', RECENT_PERIOD);

      expect(report).toMatchObject({ from: '2026-01-01', to: '2030-12-31' });
      expect(rowsOf(report, 'spend_headline')).toEqual([
        { label: 'PENDING', value: 350 },
        { label: 'APPROVED', value: 40 },
        { label: 'IMPLEMENTED', value: 0 },
        { label: 'REJECTED', value: 0 },
      ]);
      expect(rowsOf(report, 'requests_by_decision')).toEqual([
        { state: 'PENDING', requests: 2 },
        { state: 'APPROVED', requests: 1 },
      ]);
    });

    it('returns no chart at all when the period has no data', async () => {
      const report = await built(PEOPLE.training, 'training', 'requests_pipeline', { from: '2019-01-01', to: '2020-12-31' });

      expect(report.charts).toEqual([]);
      expect(capture.byOperation('reports.chart')).toEqual([]);
    });
  });

  describe('HTTP routes', () => {
    async function get(path: string, role: string | null, email = 'synthetic.user@example.test'): Promise<request.Response> {
      const call = request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${await tokens.serviceToken()}`);
      if (role === null) return call;
      return call.set('X-User-Authorization', `Bearer ${await tokens.issue({ audience: ['lighthouse-api'], authorizedParty: 'lighthouse-web', claims: identityClaims(email, role) })}`);
    }

    it('lists only the reports of the role of the caller', async () => {
      const response = await get('/internal/analytics/reports', 'finance');

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        reports: [
          { id: 'requests_pipeline', title: 'Training requests', description: 'Training requests by stage, state, business unit, cost and month.' },
          { id: 'finance_spend', title: 'Paid training spend', description: 'Paid requests by decision, month and business unit.' },
        ],
      });
    });

    it('returns a report with its charts and the period, without the skipped list', async () => {
      const response = await get('/internal/analytics/reports/my_progress?from=2026-01-01&to=2030-12-31', 'employee', PEOPLE.employee);

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(Object.keys(response.body)).toEqual(['id', 'title', 'dataAsOf', 'from', 'to', 'charts']);
      expect(response.body).toMatchObject({ id: 'my_progress', title: 'My progress', dataAsOf: '2030-06-01', from: '2026-01-01', to: '2030-12-31' });
      expect(response.body.charts.map((chart: Chart) => chart.id)).toEqual(['my_headline', 'my_obligations_state', 'my_deadlines']);
    });

    it('answers 404 for a report the role is not offered and for an unknown report, without saying which', async () => {
      const notOffered = await get('/internal/analytics/reports/compliance_overview', 'finance');
      const unknown = await get('/internal/analytics/reports/unknown', 'finance');

      expect(notOffered.status).toBe(404);
      expect(unknown.status).toBe(404);
      expect(notOffered.body).toMatchObject({ status: 404, detail: 'Resource not found.' });
      expect(unknown.body.detail).toBe(notOffered.body.detail);
    });

    it.each([
      ['from=2026-02-30', 'from must be a real date in YYYY-MM-DD format'],
      ['to=12-31-2026', 'to must be a real date in YYYY-MM-DD format'],
      ['from=2026-01-01&from=2026-02-01', 'from must be a real date in YYYY-MM-DD format'],
      ['from=2026-03-01&to=2026-02-01', 'from must not be after to'],
      ['from=2020-01-01&to=2026-01-01', 'The period must not be longer than 1826 days'],
    ])('answers 400 for %s', async (query, detail) => {
      const response = await get(`/internal/analytics/reports/requests_pipeline?${query}`, 'training');

      expect(response.status).toBe(400);
      expect(response.body.detail).toBe(detail);
      expect(capture.byOperation('mcp.sql')).toEqual([]);
    });

    it('answers 401 without the user token or the service token and 403 for an administrator', async () => {
      const withoutUser = await get('/internal/analytics/reports', null);
      const withoutService = await request(app.getHttpServer())
        .get('/internal/analytics/reports')
        .set('X-User-Authorization', `Bearer ${await tokens.userToken(['training'])}`);
      const admin = await get('/internal/analytics/reports/requests_pipeline', 'admin');

      expect(withoutUser.status).toBe(401);
      expect(withoutService.status).toBe(401);
      expect(admin.status).toBe(403);
      expect(capture.byOperation('mcp.sql')).toEqual([]);
    });
  });

  describe('build_report tool', () => {
    function session(user: UserContext, tools: RolePolicy['tools'] = ['run_sql', 'build_chart', 'build_report'], maxToolCalls = 12): InvestigationSession {
      return new InvestigationSession('investigation', user, Number.MAX_SAFE_INTEGER, maxToolCalls, policy(tools));
    }

    it('builds every chart of the report into the answer in one tool call', async () => {
      const current = session(person(PEOPLE.finance, 'finance'), ['build_report'], 1);

      const result = await tools.buildReport(current, { report: 'finance_spend' });

      expect(result.outcome).toBe('success');
      expect(result.payload).toEqual({
        charts: [
          { marker: '[[chart:c1]]', title: 'Spend at a glance', rows: 4, truncated: false, preview: current.charts[0]?.rows },
          { marker: '[[chart:c2]]', title: 'Paid request cost by month', rows: 2, truncated: false, preview: current.charts[1]?.rows },
          { marker: '[[chart:c3]]', title: 'Paid request cost by business unit', rows: 2, truncated: false, preview: current.charts[2]?.rows },
          { marker: '[[chart:c4]]', title: 'Paid requests by decision', rows: 2, truncated: false, preview: current.charts[3]?.rows },
        ],
        skipped: [],
      });
      expect(result.count).toBe(10);
      expect(current.charts.map((chart) => [chart.id, chart.title])).toEqual([
        ['c1', 'Spend at a glance'],
        ['c2', 'Paid request cost by month'],
        ['c3', 'Paid request cost by business unit'],
        ['c4', 'Paid requests by decision'],
      ]);
      expect(current.charts[0]?.rows).toEqual([
        { label: 'PENDING', value: 350 },
        { label: 'APPROVED', value: 40 },
        { label: 'IMPLEMENTED', value: 0 },
        { label: 'REJECTED', value: 0 },
      ]);
      expect(current.toolCalls.map(({ tool, outcome, rows }) => ({ tool, outcome, rows }))).toEqual([{ tool: 'build_report', outcome: 'success', rows: 10 }]);
      expect(current.reserveToolCall()).toBe(false);
      expect(progressOf(current.toolCalls[0]!, 5)).toEqual({ type: 'progress', activity: 'build_report', outcome: 'success', elapsedMs: 5 });
    });

    it('stores each chart with its note and previews its rows', async () => {
      const current = session(person(PEOPLE.training, 'training'));

      const result = await tools.buildReport(current, { report: 'ifcam_history' });
      const [runs] = result.payload.charts as { rows: number; preview: unknown[] }[];

      expect(runs?.rows).toBe(8);
      expect(runs?.preview).toEqual(current.charts[0]?.rows.slice(0, 8));
      expect(current.charts[0]?.note).toBe('Up to the 40 most recent runs.');
    });

    it('fills the answer up to six charts and lists the charts that did not fit as skipped', async () => {
      const current = session(person(PEOPLE.training, 'training'));
      for (let chart = 0; chart < 4; chart += 1) {
        current.addChart({ type: 'bar', title: `Earlier ${chart}`, unit: 'count', x: 'a', y: ['b'], rows: [{ a: 'x', b: 1 }], truncated: false });
      }

      const result = await tools.buildReport(current, { report: 'requests_pipeline' });

      expect(result.payload).toMatchObject({
        charts: [
          { marker: '[[chart:c5]]', title: 'Requests at a glance' },
          { marker: '[[chart:c6]]', title: 'Open requests by stage' },
        ],
        skipped: ['Requests by business unit and state', 'Requested cost by business unit', 'Paid and free requests', 'Requests by month'],
      });
      expect(current.charts).toHaveLength(6);

      const full = await tools.buildReport(current, { report: 'catalogue' });

      expect(full.payload).toEqual({
        charts: [],
        skipped: ['Catalogue at a glance', 'Courses by provider and category', 'Courses by duration', 'Courses with and without a duration'],
      });
      expect(capture.byOperation('reports.chart')).toEqual([]);
    });

    it('is refused when the role policy does not include it', async () => {
      const current = session(person(PEOPLE.training, 'training'), ['run_sql', 'build_chart']);

      const result = await tools.buildReport(current, { report: 'catalogue' });

      expect(result).toEqual({ outcome: 'rejected', payload: { error: 'Tool disabled for this profile' }, count: 0 });
      expect(current.charts).toEqual([]);
      expect(capture.byOperation('mcp.sql')).toEqual([]);
    });

    it('refuses a report of another role and an invalid period without running queries', async () => {
      const current = session(person(PEOPLE.employee, 'employee'));

      const otherRole = await tools.buildReport(current, { report: 'compliance_overview' });
      const badPeriod = await tools.buildReport(current, { report: 'my_progress', from: '2026-03-01', to: '2026-02-01' });

      expect(otherRole.payload).toEqual({ error: 'Report compliance_overview is not offered to this profile' });
      expect(badPeriod.payload).toEqual({ error: 'from must not be after to' });
      expect(current.charts).toEqual([]);
      expect(capture.byOperation('mcp.sql')).toEqual([]);
    });
  });
});
