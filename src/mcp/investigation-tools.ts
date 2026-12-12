import { Injectable } from '@nestjs/common';
import type { UserContext } from '../platform/auth/user-context.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { ANALYTICS_SCHEMA } from './allowed-sql.js';
import { chartFrom } from './charts/chart-builder.js';
import { chartMarker } from './charts/chart-markers.js';
import { CHART_TOOL, MAX_CHARTS, type ChartRequest } from './charts/chart-spec.js';
import type { InvestigationSession } from './investigation-session.js';
import { SchemaCatalog } from './schema-catalog.js';
import { ScopedQueryExecutor } from './scoped-query-executor.js';
import { SqlGuard } from './sql-guard.js';

const MAX_EVIDENCE_IDS = 50;
const EVIDENCE_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
const ID_COLUMN = 'id';
const CHART_PREVIEW_ROWS = 20;

export type ToolOutcome = 'success' | 'rejected' | 'failed';

type ScopedRows = { readonly rows: Record<string, unknown>[]; readonly truncated: boolean } | { readonly reasons: readonly string[] };

export interface ToolResult {
  readonly outcome: ToolOutcome;
  readonly payload: Record<string, unknown>;
  readonly count: number;
}

function rejected(message: string, extra: Record<string, unknown> = {}): ToolResult {
  return { outcome: 'rejected', payload: { error: message, ...extra }, count: 0 };
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

@Injectable()
export class InvestigationTools {
  constructor(
    private readonly guard: SqlGuard,
    private readonly executor: ScopedQueryExecutor,
    private readonly catalog: SchemaCatalog,
    private readonly logger: StructuredLogger,
  ) {}

  listViews(session: InvestigationSession): Promise<ToolResult> {
    return this.execute(session, 'list_views', async () => {
      const views = await this.catalog.listViews();
      return { outcome: 'success', payload: { views }, count: views.length };
    });
  }

  describeView(session: InvestigationSession, name: string): Promise<ToolResult> {
    return this.execute(session, 'describe_view', async () => {
      const view = await this.catalog.describeView(name);
      return view === undefined
        ? rejected(`View ${name} does not exist`)
        : { outcome: 'success', payload: { view }, count: 1 };
    });
  }

  runSql(session: InvestigationSession, sql: string, user: UserContext = session.user): Promise<ToolResult> {
    return this.execute(session, 'run_sql', () => this.runValidated(session, sql, user));
  }

  buildChart(session: InvestigationSession, request: ChartRequest): Promise<ToolResult> {
    return this.execute(session, CHART_TOOL, async () => {
      if (!session.canAddChart) return rejected(`An answer holds at most ${MAX_CHARTS} charts`);
      const scoped = await this.scopedRows(session, request.sql);
      if ('reasons' in scoped) return rejected('The SQL was refused', { reasons: scoped.reasons });
      const built = chartFrom(request, scoped.rows, scoped.truncated);
      if ('problem' in built) return rejected(built.problem);
      const chart = session.addChart(built.chart);
      if (chart === undefined) return rejected(`An answer holds at most ${MAX_CHARTS} charts`);
      return {
        outcome: 'success',
        payload: { marker: chartMarker(chart.id), rows: chart.rows.length, truncated: chart.truncated, preview: chart.rows.slice(0, CHART_PREVIEW_ROWS) },
        count: chart.rows.length,
      };
    });
  }

  getEvidence(session: InvestigationSession, view: string, ids: string[]): Promise<ToolResult> {
    return this.execute(session, 'get_evidence', async () => {
      const problem = await this.evidenceProblem(view, ids);
      if (problem !== undefined) return rejected(problem);
      const list = ids.map(quoteLiteral).join(', ');
      return this.runValidated(
        session,
        `select * from ${ANALYTICS_SCHEMA}.${quoteIdentifier(view)} where ${ID_COLUMN}::text in (${list})`,
      );
    });
  }

  private async evidenceProblem(view: string, ids: string[]): Promise<string | undefined> {
    if (ids.length === 0 || ids.length > MAX_EVIDENCE_IDS) {
      return `Between 1 and ${MAX_EVIDENCE_IDS} ids are required`;
    }
    if (!ids.every((id) => EVIDENCE_ID_PATTERN.test(id))) return 'Ids contain unsupported characters';
    const description = await this.catalog.describeView(view);
    if (description === undefined) return `View ${view} does not exist`;
    if (!description.columns.some((column) => column.name === ID_COLUMN)) {
      return `View ${view} has no ${ID_COLUMN} column`;
    }
    return undefined;
  }

  private async runValidated(session: InvestigationSession, sql: string, user: UserContext = session.user): Promise<ToolResult> {
    const scoped = await this.scopedRows(session, sql, user);
    if ('reasons' in scoped) return rejected('The SQL was refused', { reasons: scoped.reasons });
    return { outcome: 'success', payload: { rows: scoped.rows, truncated: scoped.truncated }, count: scoped.rows.length };
  }

  private async scopedRows(session: InvestigationSession, sql: string, user: UserContext = session.user): Promise<ScopedRows> {
    const validation = this.guard.validate(sql);
    if (!validation.valid) return { reasons: validation.reasons };
    const { rows, truncated } = await this.executor.run(user, validation.sql);
    session.returnedEvidence.record(validation.views, rows);
    return { rows, truncated };
  }

  private async execute(
    session: InvestigationSession,
    tool: string,
    work: () => Promise<ToolResult>,
  ): Promise<ToolResult> {
    const elapsedMs = startStopwatch();
    const result = session.allowsTool(tool) ? await this.guarded(session, work) : rejected('Tool disabled for this profile');
    session.record({ tool, outcome: result.outcome, durationMs: elapsedMs(), rows: result.count });
    this.logger.info('tool call finished', {
      operation: 'mcp.tool',
      tool,
      outcome: result.outcome,
      durationMs: elapsedMs(),
      count: result.count,
    });
    return result;
  }

  private async guarded(
    session: InvestigationSession,
    work: () => Promise<ToolResult>,
  ): Promise<ToolResult> {
    if (!session.isOpen) return rejected('The investigation is closed');
    if (!session.reserveToolCall()) return rejected('The tool call budget of this investigation is exhausted');
    try {
      return await work();
    } catch {
      return { outcome: 'failed', payload: { error: 'The tool failed or timed out' }, count: 0 };
    }
  }
}
