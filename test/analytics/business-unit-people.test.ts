import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import { SchemaCatalog } from '../../src/mcp/schema-catalog.js';
import { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { LogCapture } from '../support/log-capture.js';

function person(email: string, role: Role): UserContext {
  return { subject: `subject-${email}`, username: email, email, role };
}

const training = person('training.one@example.test', 'training');
const managerOne = person('manager.one@example.test', 'manager');
const employeeA = person('report.a@example.test', 'employee');
const finance = person('finance.one@example.test', 'finance');

const SQL =
  "select display_name, job_title, business_unit, employee_type, state, obligations, non_compliant, at_risk, compliant_count, reference_date::text as reference_date from analytics.business_unit_people where person_id::text in ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000202') order by display_name";

describe('business unit people view', () => {
  let fixture: FixtureDatabase;
  let database: McpDatabase;
  let capture: LogCapture;
  let executor: ScopedQueryExecutor;
  const guard = new SqlGuard();

  beforeAll(async () => {
    fixture = await FixtureDatabase.startWithViews(['business-unit-people-fixture.sql']);
    capture = new LogCapture();
    database = fixture.mcpDatabase(capture.logger);
    executor = new ScopedQueryExecutor(database, capture.logger);
  });

  afterAll(async () => {
    await database.onModuleDestroy();
    await fixture.stop();
  });

  async function rows(user: UserContext, sql: string): Promise<Record<string, unknown>[]> {
    const validation = guard.validate(sql);
    if (!validation.valid) throw new Error(`Guard rejected: ${validation.reasons.join(', ')}`);
    return (await executor.run(user, validation.sql)).rows;
  }

  it('lists the active people with the dashboard business unit bucket and their obligation counts', async () => {
    expect(await rows(training, SQL)).toEqual([
      { display_name: 'Report A', job_title: 'Analyst', business_unit: 'ops', employee_type: 'Internal', state: 'NON_COMPLIANT', obligations: 4, non_compliant: 2, at_risk: 1, compliant_count: 1, reference_date: '2030-06-01' },
      { display_name: 'Report B', job_title: null, business_unit: 'Unknown', employee_type: 'External', state: 'AT_RISK', obligations: 1, non_compliant: 0, at_risk: 1, compliant_count: 0, reference_date: '2030-06-01' },
    ]);
  });

  it('counts the same active people per business unit as the dashboard rows', async () => {
    const people = await rows(training, 'select business_unit, count(*)::int as people from analytics.business_unit_people group by business_unit order by business_unit');
    const dashboard = await rows(training, 'select bu as business_unit, people::int as people from analytics.business_unit_compliance order by bu');
    expect(people).toEqual([
      { business_unit: 'finance', people: 1 },
      { business_unit: 'ops', people: 4 },
      { business_unit: 'training', people: 1 },
      { business_unit: 'Unknown', people: 1 },
    ]);
    expect(dashboard).toEqual([
      { business_unit: 'finance', people: 1 },
      { business_unit: 'ops', people: 4 },
      { business_unit: 'training', people: 1 },
      { business_unit: 'Unknown', people: 1 },
    ]);
  });

  it('shows nothing to employees, managers and finance', async () => {
    for (const user of [employeeA, managerOne, finance]) {
      expect(await rows(user, 'select id from analytics.business_unit_people')).toEqual([]);
    }
  });

  it('is described in the catalogue the assistant and MCP clients read', async () => {
    const view = await new SchemaCatalog(database, capture.logger).describeView('business_unit_people');
    expect(view?.comment).toContain('Visible to Training only');
    expect(view?.columns.map((column) => column.name)).toEqual([
      'id',
      'person_id',
      'display_name',
      'job_title',
      'business_unit',
      'category',
      'employee_type',
      'state',
      'obligations',
      'non_compliant',
      'at_risk',
      'compliant_count',
      'manager_person_id',
      'reference_date',
      'source_ref',
    ]);
  });
});
