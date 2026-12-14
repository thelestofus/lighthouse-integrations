import { Inject, Injectable } from '@nestjs/common';
import { DataFreshness } from '../ai/data-freshness.js';
import { chartFrom } from '../mcp/charts/chart-builder.js';
import type { Chart } from '../mcp/charts/chart-spec.js';
import type { ScopedRows } from '../mcp/investigation-tools.js';
import { ScopedQueryExecutor } from '../mcp/scoped-query-executor.js';
import { SqlGuard } from '../mcp/sql-guard.js';
import type { Role, UserContext } from '../platform/auth/user-context.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { CLOCK, type Clock } from '../platform/time/clock.js';
import { reportFor, reportsFor, type Report, type ReportChart } from './report-catalogue.js';
import { chartRange, parsePeriod, periodPredicate, type PeriodInput, type ReportPeriod } from './report-period.js';

export type RowSource = (sql: string) => Promise<ScopedRows>;

export interface ReportSummary {
  readonly id: string;
  readonly title: string;
  readonly description: string;
}

export interface BuiltReport {
  readonly id: string;
  readonly title: string;
  readonly dataAsOf: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly charts: readonly Chart[];
  readonly skipped: readonly string[];
}

export type ReportBuild = { readonly report: BuiltReport } | { readonly unknown: true } | { readonly invalid: string };

export interface BuildOptions {
  readonly source?: RowSource;
  readonly capacity?: number;
}

interface ChartContext {
  readonly report: Report;
  readonly period: ReportPeriod;
  readonly anchor: string;
  readonly source: RowSource;
}

function dayOf(timestamp: string): string {
  return timestamp.slice(0, 10);
}

@Injectable()
export class ReportService {
  constructor(
    private readonly guard: SqlGuard,
    private readonly executor: ScopedQueryExecutor,
    private readonly freshness: DataFreshness,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly logger: StructuredLogger,
  ) {}

  offered(role: Role): ReportSummary[] {
    return reportsFor(role).map(({ id, title, description }) => ({ id, title, description }));
  }

  async build(user: UserContext, id: string, input: PeriodInput, options: BuildOptions = {}): Promise<ReportBuild> {
    const report = reportFor(user.role, id);
    if (report === undefined) return { unknown: true };
    const parsed = parsePeriod(input);
    if ('problem' in parsed) return { invalid: parsed.problem };
    const elapsedMs = startStopwatch();
    const freshness = await this.freshness.read(user);
    const dataAsOf = freshness === null ? null : dayOf(freshness);
    const context: ChartContext = {
      report,
      period: parsed.period,
      anchor: dataAsOf ?? dayOf(this.clock.now().toISOString()),
      source: options.source ?? ((sql) => this.scopedRows(user, sql)),
    };
    const capacity = options.capacity ?? report.charts.length;
    const charts: Chart[] = [];
    const skipped: string[] = [];
    for (const chart of report.charts) {
      if (charts.length >= capacity) {
        skipped.push(chart.layout.title);
        continue;
      }
      const built = await this.chartOf(context, chart);
      if (built !== undefined) charts.push(built);
    }
    this.logger.info('report built', { operation: 'reports.build', outcome: 'success', report: report.id, count: charts.length, durationMs: elapsedMs() });
    return {
      report: { id: report.id, title: report.title, dataAsOf, from: parsed.period.from ?? null, to: parsed.period.to ?? null, charts, skipped },
    };
  }

  private async chartOf(context: ChartContext, chart: ReportChart): Promise<Chart | undefined> {
    const range = chartRange(context.period, context.anchor, chart.date?.window);
    const sql = chart.sql(chart.date === undefined ? 'true' : periodPredicate(chart.date.column, range.period));
    const scoped = await context.source(sql);
    if ('reasons' in scoped) return this.refused(context.report, chart, scoped.reasons.join('; '));
    if (scoped.rows.length === 0) return undefined;
    const note = range.note ?? chart.layout.note;
    const built = chartFrom({ ...chart.layout, ...(note === undefined ? {} : { note }), sql }, scoped.rows, scoped.truncated);
    if ('problem' in built) return this.refused(context.report, chart, built.problem);
    return { id: chart.id, ...built.chart };
  }

  private refused(report: Report, chart: ReportChart, reason: string): undefined {
    this.logger.error('report chart refused', { operation: 'reports.chart', outcome: 'refused', report: report.id, chart: chart.id, reason });
    return undefined;
  }

  private async scopedRows(user: UserContext, sql: string): Promise<ScopedRows> {
    const validation = this.guard.validate(sql);
    if (!validation.valid) return { reasons: validation.reasons };
    return this.executor.run(user, validation.sql);
  }
}
