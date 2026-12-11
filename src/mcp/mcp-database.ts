import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';

const MAX_CONNECTIONS = 5;
const CONNECTION_TIMEOUT_MS = 5000;

@Injectable()
export class McpDatabase implements OnModuleDestroy {
  readonly pool: Pool;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    logger: StructuredLogger,
  ) {
    const connectionUrl = new URL(settings.mcpDatabaseUrl);
    connectionUrl.username = settings.mcpDatabaseUser;
    connectionUrl.password = settings.mcpDatabasePassword;
    this.pool = new Pool({
      connectionString: connectionUrl.toString(),
      max: MAX_CONNECTIONS,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    });
    this.pool.on('error', (error) =>
      logger.error('idle database client failed', {
        dependency: 'postgres',
        outcome: 'failed',
        errorClass: error.constructor.name,
      }),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
