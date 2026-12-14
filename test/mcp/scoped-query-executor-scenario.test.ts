import { describe, expect, it } from 'vitest';
import type { McpDatabase } from '../../src/mcp/mcp-database.js';
import { ScopedQueryExecutor } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { UserContext } from '../../src/platform/auth/user-context.js';
import { LogCapture } from '../support/log-capture.js';

const SCENARIO = '00000000-0000-0000-0000-000000000002';
const training: UserContext = { subject: 's', username: 'u', email: 'training@example.test', role: 'training' };

class RecordingClient {
  readonly calls: { text: string; values?: unknown[] }[] = [];

  async query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }> {
    this.calls.push({ text, values });
    return { rows: [] };
  }

  release(): void {}
}

async function scopedCalls(user: UserContext) {
  const client = new RecordingClient();
  const database = { pool: { connect: async () => client } } as unknown as McpDatabase;
  const validation = new SqlGuard().validate('select id from analytics.people');
  if (!validation.valid) throw new Error('Guard rejected the query');
  await new ScopedQueryExecutor(database, new LogCapture().logger).run(user, validation.sql);
  return client.calls;
}

describe('ScopedQueryExecutor scenario setting', () => {
  it('passes the selected scenario as the third setting', async () => {
    const calls = await scopedCalls({ ...training, scenarioId: SCENARIO });
    expect(calls).toHaveLength(4);
    expect(calls[0]?.text).toBe("BEGIN READ ONLY; SET LOCAL statement_timeout = '5s'; SET LOCAL search_path = pg_catalog");
    expect(calls[1]?.text).toContain('lighthouse.scenario_id');
    expect(calls[1]?.values).toEqual([training.email, 'training', SCENARIO]);
    expect(calls[2]?.text).toContain('analytics');
    expect(calls[3]?.text).toBe('ROLLBACK');
  });

  it('passes an empty third setting without a selection', async () => {
    expect((await scopedCalls(training))[1]?.values).toEqual([training.email, 'training', '']);
  });
});
