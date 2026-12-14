import { Module } from '@nestjs/common';
import { DataFreshness } from '../ai/data-freshness.js';
import { ReportService } from '../reports/report.service.js';
import { ActionRunner } from './action-runner.js';
import { ActionToolRegistry } from './action-tool-registry.js';
import { ActionTools } from './action-tools.js';
import { CatalogActions } from './catalog-actions.js';
import { ComplianceClient } from './compliance-client.js';
import { DomainVocabulary } from './domain-vocabulary.js';
import { CertificationFiles } from './certification-files.js';
import { IfcamTools } from './ifcam-tools.js';
import { InvestigationTools } from './investigation-tools.js';
import { LearningClient } from './learning-client.js';
import { McpBearerGuard } from './mcp-bearer.guard.js';
import { McpController } from './mcp.controller.js';
import { McpDatabase } from './mcp-database.js';
import { McpServerFactory } from './mcp-server-factory.js';
import { McpSessionStore } from './mcp-session-store.js';
import { PersonKpiTools } from './person-kpi-tools.js';
import { SchemaCatalog } from './schema-catalog.js';
import { ScopedQueryExecutor } from './scoped-query-executor.js';
import { SelfServiceActions } from './self-service-actions.js';
import { SettingsActions } from './settings-actions.js';
import { SqlGuard } from './sql-guard.js';

@Module({
  controllers: [McpController],
  providers: [
    McpDatabase,
    SqlGuard,
    ScopedQueryExecutor,
    DataFreshness,
    ReportService,
    SchemaCatalog,
    DomainVocabulary,
    McpSessionStore,
    McpBearerGuard,
    InvestigationTools,
    LearningClient,
    ComplianceClient,
    CertificationFiles,
    IfcamTools,
    PersonKpiTools,
    ActionRunner,
    ActionTools,
    SelfServiceActions,
    CatalogActions,
    SettingsActions,
    ActionToolRegistry,
    McpServerFactory,
  ],
  exports: [
    McpSessionStore,
    InvestigationTools,
    PersonKpiTools,
    ActionTools,
    ScopedQueryExecutor,
    SqlGuard,
    SchemaCatalog,
    DomainVocabulary,
    DataFreshness,
    ReportService,
  ],
})
export class McpModule {}
