import { Module } from '@nestjs/common';
import { InvestigationTools } from './investigation-tools.js';
import { McpBearerGuard } from './mcp-bearer.guard.js';
import { McpController } from './mcp.controller.js';
import { McpDatabase } from './mcp-database.js';
import { McpServerFactory } from './mcp-server-factory.js';
import { McpSessionStore } from './mcp-session-store.js';
import { SchemaCatalog } from './schema-catalog.js';
import { ScopedQueryExecutor } from './scoped-query-executor.js';
import { SqlGuard } from './sql-guard.js';

@Module({
  controllers: [McpController],
  providers: [
    McpDatabase,
    SqlGuard,
    ScopedQueryExecutor,
    SchemaCatalog,
    McpSessionStore,
    McpBearerGuard,
    InvestigationTools,
    McpServerFactory,
  ],
  exports: [McpSessionStore, InvestigationTools, ScopedQueryExecutor, SqlGuard, SchemaCatalog],
})
export class McpModule {}
