import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { LogCapture } from '../support/log-capture.js';

function person(email: string, role: Role): UserContext {
  return { subject: `subject-${email}`, username: email, email, role };
}

const finance = person('finance.one@example.test', 'finance');
const training = person('training.one@example.test', 'training');
const employeeB = person('report.b@example.test', 'employee');
const employeeA = person('report.a@example.test', 'employee');

describe('certification requests in the analytics views', () => {
  let fixture: FixtureDatabase;
  let database: McpDatabase;
  let executor: ScopedQueryExecutor;
  const guard = new SqlGuard();

  beforeAll(async () => {
    fixture = await FixtureDatabase.startWithViews(['certification-request-fixture.sql']);
    const capture = new LogCapture();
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

  const SQL =
    "select id, course_id, course_title, certification_id, certification_name, stage from analytics.training_requests where id = '90'";

  it('shows Finance a pending certification request at the Finance stage with its name', async () => {
    expect(await rows(finance, SQL)).toEqual([
      { id: '90', course_id: null, course_title: 'First aid', certification_id: 'CERT-2', certification_name: 'First aid', stage: 'FINANCE' },
    ]);
  });

  it('shows the certification request in paid_requests to Finance, Training and the requester only', async () => {
    const paid = "select id, certification_name from analytics.paid_requests where id = '90'";

    expect(await rows(finance, paid)).toEqual([{ id: '90', certification_name: 'First aid' }]);
    expect(await rows(training, paid)).toEqual([{ id: '90', certification_name: 'First aid' }]);
    expect(await rows(employeeB, paid)).toEqual([{ id: '90', certification_name: 'First aid' }]);
    expect(await rows(employeeA, paid)).toEqual([]);
  });

  it('never flags a certification request as a paid request for a completed course', async () => {
    expect(await rows(training, "select id from analytics.paid_requests_already_completed where id = '90'")).toEqual([]);
  });
});
