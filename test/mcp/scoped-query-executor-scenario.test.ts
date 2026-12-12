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

async function settingValues(user: UserContext): Promise<unknown[] | undefined> {
  const client = new RecordingClient();
  const database = { pool: { connect: async () => client } } as unknown as McpDatabase;
  const validation = new SqlGuard().validate('select id from analytics.people');
  if (!validation.valid) throw new Error('Guard rejected the query');
  await new ScopedQueryExecutor(database, new LogCapture().logger).run(user, validation.sql);
  return client.calls.find((call) => call.text.includes('lighthouse.scenario_id'))?.values;
}

describe('ScopedQueryExecutor scenario setting', () => {
  it('passes the selected scenario as the third setting', async () => {
    expect(await settingValues({ ...training, scenarioId: SCENARIO })).toEqual([training.email, 'training', SCENARIO]);
  });

  it('passes an empty third setting without a selection', async () => {
    expect(await settingValues(training)).toEqual([training.email, 'training', '']);
  });
});
