import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import type { Settings } from '../../src/platform/config/settings.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import { TEST_SETTINGS } from './test-app.js';

const DEFAULT_FIXTURE = 'analytics-fixture.sql';
const SOURCE_SCHEMAS = 'source-schemas.sql';
const ANALYTICS_SEED = 'analytics-seed.sql';
const VIEWS = [
  new URL('../../db/analytics/V1__views.sql', import.meta.url),
  new URL('../../db/analytics/V2__assistant_views.sql', import.meta.url),
  new URL('../../db/analytics/V3__course_catalog.sql', import.meta.url),
];

function fixtureUrl(name: string): URL {
  return new URL(`../fixtures/${name}`, import.meta.url);
}

export class FixtureDatabase {
  private constructor(
    private readonly container: StartedPostgreSqlContainer,
    private readonly mcpPassword: string,
  ) {}

  static async start(fixtureName: string = DEFAULT_FIXTURE): Promise<FixtureDatabase> {
    return FixtureDatabase.create([fixtureUrl(fixtureName)]);
  }

  static async startWithViews(extraFixtures: string[] = []): Promise<FixtureDatabase> {
    return FixtureDatabase.create([
      fixtureUrl(SOURCE_SCHEMAS),
      fixtureUrl(ANALYTICS_SEED),
      ...VIEWS,
      ...extraFixtures.map(fixtureUrl),
    ]);
  }

  private static async create(scripts: URL[]): Promise<FixtureDatabase> {
    const container = await new PostgreSqlContainer('postgres:17').start();
    const mcpPassword = randomUUID();
    const admin = new Client({ connectionString: container.getConnectionUri() });
    await admin.connect();
    await admin.query(`create role lighthouse_mcp login password '${mcpPassword}'`);
    for (const script of scripts) await admin.query(await readFile(script, 'utf8'));
    await admin.end();
    return new FixtureDatabase(container, mcpPassword);
  }

  mcpDatabase(logger: StructuredLogger): McpDatabase {
    const settings: Settings = {
      ...TEST_SETTINGS,
      mcpDatabaseUrl: `postgresql://${this.container.getHost()}:${this.container.getPort()}/${this.container.getDatabase()}`,
      mcpDatabaseUser: 'lighthouse_mcp',
      mcpDatabasePassword: this.mcpPassword,
    };
    return new McpDatabase(settings, logger);
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }
}
