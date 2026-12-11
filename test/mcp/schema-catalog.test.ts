import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import { SchemaCatalog } from '../../src/mcp/schema-catalog.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { LogCapture } from '../support/log-capture.js';

describe('SchemaCatalog', () => {
  let fixture: FixtureDatabase;
  let database: McpDatabase;
  let capture: LogCapture;
  let catalog: SchemaCatalog;

  beforeAll(async () => {
    fixture = await FixtureDatabase.start();
    capture = new LogCapture();
    database = fixture.mcpDatabase(capture.logger);
    catalog = new SchemaCatalog(database, capture.logger);
  });

  afterAll(async () => {
    await database.onModuleDestroy();
    await fixture.stop();
  });

  it('lists only the analytics views the role may read, with columns, types and comments', async () => {
    const views = await catalog.listViews();

    expect(views.map((view) => view.name)).toEqual(['learning_progress', 'number_series', 'team_obligations']);
    expect(views.find((view) => view.name === 'team_obligations')).toEqual({
      name: 'team_obligations',
      comment: 'Obligations visible to the current person',
      columns: [
        { name: 'person_email', type: 'text' },
        { name: 'full_name', type: 'text' },
        { name: 'obligation_id', type: 'integer' },
        { name: 'title', type: 'text' },
        { name: 'status', type: 'text', comment: 'open or done' },
        { name: 'due_date', type: 'date' },
      ],
    });
  });

  it('describes a single view', async () => {
    expect(await catalog.describeView('learning_progress')).toEqual({
      name: 'learning_progress',
      comment: 'Learning progress per obligation',
      columns: [
        { name: 'person_email', type: 'text' },
        { name: 'obligation_id', type: 'integer' },
        { name: 'progress', type: 'integer' },
      ],
    });
  });

  it('returns nothing for a view the role cannot read or that does not exist', async () => {
    expect(await catalog.describeView('restricted_view')).toBeUndefined();
    expect(await catalog.describeView('missing_view')).toBeUndefined();
    expect(await catalog.describeView("x' or '1'='1")).toBeUndefined();
  });

  it('logs the catalog read outcome', async () => {
    capture.reset();

    await catalog.listViews();

    expect(capture.byOperation('mcp.catalog')).toEqual([
      expect.objectContaining({ outcome: 'success', count: 3, durationMs: expect.any(Number) }),
    ]);
  });
});
