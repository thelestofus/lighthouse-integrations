import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { UserContext } from '../platform/auth/user-context.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import { McpDatabase } from './mcp-database.js';
import { QueryTimeoutError } from './query-timeout.error.js';
import type { ValidatedSql } from './sql-guard.js';

export const MAX_ROWS = 500;
export const MAX_RESPONSE_BYTES = 1024 * 1024;

const STATEMENT_TIMEOUT = '5s';
const QUERY_CANCELED = '57014';

export interface QueryResult {
  readonly rows: Record<string, unknown>[];
  readonly truncated: boolean;
}

@Injectable()
export class ScopedQueryExecutor {
  constructor(
    private readonly database: McpDatabase,
    private readonly logger: StructuredLogger,
  ) {}

  async run(user: UserContext, sql: ValidatedSql): Promise<QueryResult> {
    const elapsedMs = startStopwatch();
    let client: PoolClient | undefined;
    let failed = false;
    try {
      client = await this.database.pool.connect();
      const result = await this.runInReadOnlyTransaction(client, user, sql);
      this.logger.info('sql executed', {
        operation: 'mcp.sql',
        outcome: 'success',
        durationMs: elapsedMs(),
        count: result.rows.length,
        truncated: result.truncated,
      });
      return result;
    } catch (error) {
      failed = true;
      const translated = markLogged(this.translate(error));
      this.logger.error('sql failed', {
        operation: 'mcp.sql',
        outcome: 'failed',
        durationMs: elapsedMs(),
        errorClass: translated.constructor.name,
      });
      throw translated;
    } finally {
      client?.release(failed);
    }
  }

  private async runInReadOnlyTransaction(
    client: PoolClient,
    user: UserContext,
    sql: ValidatedSql,
  ): Promise<QueryResult> {
    await client.query('BEGIN READ ONLY');
    try {
      await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
      await client.query('SET LOCAL search_path = pg_catalog');
      await client.query(
        "select set_config('lighthouse.person_email', $1, true), set_config('lighthouse.role', $2, true), set_config('lighthouse.scenario_id', $3, true)",
        [user.email, user.role, user.scenarioId ?? ''],
      );
      const { rows } = await client.query<Record<string, unknown>>(
        `select * from (${sql}) q limit $1`,
        [MAX_ROWS + 1],
      );
      return this.capped(rows);
    } finally {
      await client.query('ROLLBACK');
    }
  }

  private capped(fetched: Record<string, unknown>[]): QueryResult {
    const rows: Record<string, unknown>[] = [];
    let bytes = 0;
    for (const row of fetched.slice(0, MAX_ROWS)) {
      bytes += JSON.stringify(row).length;
      if (bytes > MAX_RESPONSE_BYTES) return { rows, truncated: true };
      rows.push(row);
    }
    return { rows, truncated: fetched.length > MAX_ROWS };
  }

  private translate(error: unknown): Error {
    const code = (error as { code?: unknown }).code;
    if (code === QUERY_CANCELED) return new QueryTimeoutError();
    return error instanceof Error ? error : new Error('Unknown database failure');
  }
}
