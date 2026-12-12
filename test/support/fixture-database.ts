import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import type { Settings } from '../../src/platform/config/settings.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import { TEST_SETTINGS } from './test-app.js';

const DEFAULT_FIXTURE = 'analytics-fixture.sql';
const SOURCE_SCHEMAS = 'source-schemas.sql';
const ANALYTICS_SEED = 'analytics-seed.sql';
const VIEWS_DIRECTORY = new URL('../../db/analytics/', import.meta.url);

function fixtureUrl(name: string): URL {
  return new URL(`../fixtures/${name}`, import.meta.url);
}

export async function viewScripts(): Promise<URL[]> {
  const names = (await readdir(VIEWS_DIRECTORY)).filter((name) => /^V\d+__.*\.sql$/.test(name));
  return names.sort((a, b) => Number.parseInt(a.slice(1), 10) - Number.parseInt(b.slice(1), 10)).map((name) => new URL(name, VIEWS_DIRECTORY));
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
      ...(await viewScripts()),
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

  async applyViewsAgain(): Promise<void> {
    const admin = new Client({ connectionString: this.container.getConnectionUri() });
    await admin.connect();
    try {
      for (const script of await viewScripts()) await admin.query(await readFile(script, 'utf8'));
    } finally {
      await admin.end();
    }
  }

  async viewExists(schema: string, name: string): Promise<boolean> {
    const admin = new Client({ connectionString: this.container.getConnectionUri() });
    await admin.connect();
    try {
      const { rowCount } = await admin.query('select 1 from information_schema.views where table_schema = $1 and table_name = $2', [schema, name]);
      return rowCount === 1;
    } finally {
      await admin.end();
    }
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }
}
