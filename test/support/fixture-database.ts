import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import type { Settings } from '../../src/platform/config/settings.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';
import { TEST_SETTINGS } from './test-app.js';

const DEFAULT_FIXTURE = 'analytics-fixture.sql';

export class FixtureDatabase {
  private constructor(
    private readonly container: StartedPostgreSqlContainer,
    private readonly mcpPassword: string,
  ) {}

  static async start(fixtureName: string = DEFAULT_FIXTURE): Promise<FixtureDatabase> {
    const container = await new PostgreSqlContainer('postgres:17').start();
    const mcpPassword = randomUUID();
    const admin = new Client({ connectionString: container.getConnectionUri() });
    await admin.connect();
    await admin.query(`create role lighthouse_mcp login password '${mcpPassword}'`);
    await admin.query(await readFile(new URL(`../fixtures/${fixtureName}`, import.meta.url), 'utf8'));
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
