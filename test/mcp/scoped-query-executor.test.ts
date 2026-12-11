import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import { QueryTimeoutError } from '../../src/mcp/query-timeout.error.js';
import { ScopedQueryExecutor, type QueryResult } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { LogCapture } from '../support/log-capture.js';

function person(email: string, role: Role): UserContext {
  return { subject: `subject-${email}`, username: email, email, role };
}

const managerOne = person('manager.one@example.test', 'manager');
const managerTwo = person('manager.two@example.test', 'manager');
const finance = person('finance.one@example.test', 'finance');
const training = person('training.one@example.test', 'training');
const employeeA = person('report.a@example.test', 'employee');

describe('ScopedQueryExecutor', () => {
  let fixture: FixtureDatabase;
  let database: McpDatabase;
  let capture: LogCapture;
  let executor: ScopedQueryExecutor;
  const guard = new SqlGuard();

  beforeAll(async () => {
    fixture = await FixtureDatabase.start();
    capture = new LogCapture();
    database = fixture.mcpDatabase(capture.logger);
    executor = new ScopedQueryExecutor(database, capture.logger);
  });

  afterAll(async () => {
    await database.onModuleDestroy();
    await fixture.stop();
  });

  beforeEach(() => {
    capture.reset();
  });

  async function run(user: UserContext, sql: string): Promise<QueryResult> {
    const validation = guard.validate(sql);
    if (!validation.valid) throw new Error(`Guard rejected: ${validation.reasons.join(', ')}`);
    return executor.run(user, validation.sql);
  }

  async function values(user: UserContext, sql: string): Promise<unknown[]> {
    const { rows } = await run(user, sql);
    return rows.map((row) => Object.values(row)[0]);
  }

  it('shows each manager only the obligations of their direct reports', async () => {
    const sql = 'select person_email from analytics.team_obligations order by obligation_id';

    expect(await values(managerOne, sql)).toEqual([
      'report.a@example.test',
      'report.a@example.test',
      'report.b@example.test',
      'report.b@example.test',
    ]);
    expect(await values(managerTwo, sql)).toEqual([
      'report.c@example.test',
      'report.c@example.test',
      'report.d@example.test',
      'report.d@example.test',
    ]);
  });

  it('counts only the team of the manager over the whole view', async () => {
    const sql = 'select count(*) as total from analytics.team_obligations';

    expect(await values(managerOne, sql)).toEqual(['4']);
    expect(await values(managerTwo, sql)).toEqual(['4']);
    expect(await values(training, sql)).toEqual(['8']);
  });

  it('shows an employee only their own obligations', async () => {
    expect(await values(employeeA, 'select count(*) from analytics.team_obligations')).toEqual(['2']);
  });

  it('does not let a join widen the scope', async () => {
    const crossJoin =
      'select count(*) from analytics.team_obligations a cross join analytics.learning_progress b';
    const keyedJoin =
      'select count(*) from analytics.team_obligations a join analytics.learning_progress b on a.obligation_id = b.obligation_id';

    expect(await values(managerOne, crossJoin)).toEqual(['16']);
    expect(await values(managerOne, keyedJoin)).toEqual(['4']);
  });

  it('does not let a subquery or cte reach rows outside the scope', async () => {
    const sql =
      "with everyone as (select obligation_id from analytics.team_obligations) select count(*) from analytics.learning_progress where obligation_id in (select obligation_id from everyone)";

    expect(await values(managerTwo, sql)).toEqual(['4']);
  });

  it('gives finance rows from the compliance view and none from the learning view', async () => {
    expect(await values(finance, 'select count(*) from analytics.team_obligations')).toEqual(['8']);
    expect(await values(finance, 'select count(*) from analytics.learning_progress')).toEqual(['0']);
  });

  it('gives an unknown person no rows', async () => {
    const stranger = person('stranger@example.test', 'manager');

    expect(await values(stranger, 'select count(*) from analytics.team_obligations')).toEqual(['0']);
  });

  it('does not leak the scope of one request into the next on a reused connection', async () => {
    await run(training, 'select count(*) from analytics.team_obligations');

    const afterTraining = await run(person('nobody@example.test', 'employee'), 'select count(*) from analytics.team_obligations');

    expect(afterTraining.rows).toEqual([{ count: '0' }]);
  });

  it('keeps the database role away from the base tables', async () => {
    const attempt = executor.run(
      managerOne,
      'select * from fixture_base.people' as Parameters<ScopedQueryExecutor['run']>[1],
    );

    await expect(attempt).rejects.toMatchObject({ code: '42501' });
  });

  it('returns exactly 500 rows without truncation when the result has 500 rows', async () => {
    const result = await run(training, 'select n from analytics.number_series where n <= 500');

    expect(result.rows).toHaveLength(500);
    expect(result.truncated).toBe(false);
  });

  it('truncates at 500 rows and flags it when a 501st row exists', async () => {
    const result = await run(training, 'select n from analytics.number_series order by n');

    expect(result.rows).toHaveLength(500);
    expect(result.rows[499]).toEqual({ n: 500 });
    expect(result.truncated).toBe(true);
  });

  it('cuts a slow query with the statement timeout', async () => {
    const slow =
      'select count(*) from analytics.number_series a, analytics.number_series b, analytics.number_series c, analytics.number_series d';

    await expect(run(training, slow)).rejects.toBeInstanceOf(QueryTimeoutError);

    expect(capture.byOperation('mcp.sql')).toEqual([
      expect.objectContaining({
        level: 'error',
        outcome: 'failed',
        errorClass: 'QueryTimeoutError',
        durationMs: expect.any(Number),
      }),
    ]);
    const durationMs = capture.byOperation('mcp.sql')[0]?.durationMs as number;
    expect(durationMs).toBeGreaterThanOrEqual(4900);
    expect(durationMs).toBeLessThan(15000);
  });

  it('recovers after a timeout and serves the next query', async () => {
    expect(await values(managerOne, 'select count(*) from analytics.team_obligations')).toEqual(['4']);
  });

  it('rejects a set_config attempt in the guard before anything reaches the database', async () => {
    const validation = guard.validate(
      "select set_config('lighthouse.role', 'training', true), count(*) from analytics.team_obligations",
    );

    expect(validation).toEqual({ valid: false, reasons: ['Function set_config is not allowed'] });
    expect(capture.byOperation('mcp.sql')).toEqual([]);
  });

  it('logs the outcome without the SQL text, the values or the email', async () => {
    await run(managerOne, "select person_email from analytics.team_obligations where title = 'Safety course'");

    expect(capture.byOperation('mcp.sql')).toEqual([
      {
        timestamp: expect.any(String),
        level: 'info',
        service: 'integrations',
        environment: 'test',
        message: 'sql executed',
        operation: 'mcp.sql',
        outcome: 'success',
        durationMs: expect.any(Number),
        count: 2,
        truncated: false,
      },
    ]);
    expect(capture.raw()).not.toContain('Safety course');
    expect(capture.raw()).not.toContain('manager.one');
    expect(capture.raw()).not.toContain('analytics.');
  });
});
