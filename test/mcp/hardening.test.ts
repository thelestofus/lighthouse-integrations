import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import { MAX_RESPONSE_BYTES, ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SchemaCatalog } from '../../src/mcp/schema-catalog.js';
import { SqlGuard, type ValidatedSql } from '../../src/mcp/sql-guard.js';
import { isLogged, markLogged } from '../../src/platform/errors/logged-errors.js';
import { ProblemDetailsFilter } from '../../src/platform/errors/problem-details.filter.js';
import type { UserContext } from '../../src/platform/auth/user-context.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { LogCapture } from '../support/log-capture.js';
import { TEST_SETTINGS } from '../support/test-app.js';

const user: UserContext = {
  subject: 's',
  username: 'training.one@example.test',
  email: 'training.one@example.test',
  role: 'training',
};

function trusted(sql: string): ValidatedSql {
  return sql as ValidatedSql;
}

describe('guard hardening', () => {
  const guard = new SqlGuard();

  it.each([
    ["select lpad('x', 1000000000, 'y') from analytics.team_obligations"],
    ["select rpad('x', 1000000000, 'y') from analytics.team_obligations"],
    ['select repeat(\'x\', 1000000000) from analytics.team_obligations'],
    ['select t.to_jsonb from analytics.team_obligations t'],
    ['select t.row_to_json from analytics.team_obligations t'],
    ['select t.pg_sleep from analytics.team_obligations t'],
  ])('rejects %s', (sql) => {
    expect(guard.validate(sql).valid).toBe(false);
  });

  it('still accepts qualified columns', () => {
    expect(guard.validate('select t.person_email from analytics.team_obligations t').valid).toBe(true);
  });
});

describe('executor and catalog hardening', () => {
  let fixture: FixtureDatabase;
  let capture: LogCapture;
  let database: McpDatabase;
  let executor: ScopedQueryExecutor;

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

  it('runs queries with only pg_catalog on the search path', async () => {
    const { rows } = await executor.run(user, trusted('select current_schemas(true)::text as path'));

    expect(rows).toEqual([{ path: '{pg_catalog}' }]);
  });

  it('caps the serialized response size and reports truncation', async () => {
    const { rows, truncated } = await executor.run(
      user,
      trusted("select n, repeat('x', 200000) as blob from analytics.number_series where n <= 30"),
    );

    expect(truncated).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows).length).toBeLessThanOrEqual(MAX_RESPONSE_BYTES + rows.length * 20);
    expect(rows.length).toBeLessThan(30);
  });

  it('logs mcp.sql failed once and marks the error as logged when the connection fails', async () => {
    const unreachable = new McpDatabase(
      { ...TEST_SETTINGS, mcpDatabaseUrl: 'postgresql://127.0.0.1:1/none' },
      capture.logger,
    );
    const broken = new ScopedQueryExecutor(unreachable, capture.logger);

    const error = await broken.run(user, trusted('select 1')).catch((caught: unknown) => caught);
    await unreachable.onModuleDestroy();

    expect(capture.byOperation('mcp.sql')).toEqual([
      expect.objectContaining({ outcome: 'failed', level: 'error' }),
    ]);
    expect(isLogged(error)).toBe(true);
  });

  it('does not log an already logged error again in the exception filter', () => {
    const filter = new ProblemDetailsFilter(capture.logger);
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ path: '/x' }),
        getResponse: () => {
          const response = { status: () => response, type: () => response, send: () => response, setHeader: () => response };
          return response;
        },
      }),
    };

    filter.catch(new Error('x'), host as never);
    const logsForUnlogged = capture.lines().length;
    capture.reset();
    filter.catch(markLogged(new Error('already logged')), host as never);

    expect(logsForUnlogged).toBe(1);
    expect(capture.lines()).toEqual([]);
  });

  it('reads the catalog in a read-only transaction with a statement timeout', async () => {
    const statements: string[] = [];
    const connect = database.pool.connect.bind(database.pool) as () => Promise<{
      query: (...args: unknown[]) => Promise<unknown>;
    }>;
    vi.spyOn(database.pool, 'connect').mockImplementation((async () => {
      const client = await connect();
      const query = client.query.bind(client);
      client.query = (async (...args: unknown[]) => {
        statements.push(String(typeof args[0] === 'string' ? args[0] : ''));
        return query(...args);
      }) as typeof client.query;
      return client;
    }) as never);

    const views = await new SchemaCatalog(database, capture.logger).listViews();

    expect(views.length).toBeGreaterThan(0);
    expect(statements[0]).toBe('BEGIN READ ONLY');
    expect(statements[1]).toBe("SET LOCAL statement_timeout = '5s'");
    expect(statements.at(-1)).toBe('ROLLBACK');
    vi.restoreAllMocks();
  });
});
