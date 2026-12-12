import { Injectable } from '@nestjs/common';
import { PERSON_KPIS_TOOL } from '../ai/role-policy.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { ComplianceClient } from './compliance-client.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';

export interface PersonKpiQuery {
  readonly personId: string;
  readonly from?: string;
  readonly to?: string;
}

export interface PersonKpiCard {
  readonly key: string;
  readonly kpi: string;
  readonly unit: string;
  readonly value: number | null;
  readonly rows: readonly { readonly label: string; readonly value: number | null }[];
}

export interface PersonKpis {
  readonly headline: Record<string, unknown>;
  readonly status: Record<string, unknown>;
  readonly kpis: readonly PersonKpiCard[];
}

function rejected(message: string, extra: Record<string, unknown> = {}): ToolResult {
  return { outcome: 'rejected', payload: { error: message, ...extra }, count: 0 };
}

function pathOf(query: PersonKpiQuery, scenarioId: string | undefined): string {
  const params = new URLSearchParams({ personId: query.personId });
  if (scenarioId !== undefined) params.set('scenarioId', scenarioId);
  if (query.from !== undefined) params.set('from', query.from);
  if (query.to !== undefined) params.set('to', query.to);
  return `/api/compliance/dashboard?${params}`;
}

function scopeOf(data: unknown, personId: string): Record<string, unknown> | undefined {
  const scopes = (data as { scopes?: Record<string, Record<string, unknown>> } | null)?.scopes;
  return scopes?.[`person-${personId}`];
}

@Injectable()
export class PersonKpiTools {
  constructor(
    private readonly compliance: ComplianceClient,
    private readonly logger: StructuredLogger,
  ) {}

  available(session: InvestigationSession): boolean {
    return this.compliance.configured && session.user.role === 'training' && session.allowsTool(PERSON_KPIS_TOOL);
  }

  async personKpis(session: InvestigationSession, query: PersonKpiQuery): Promise<ToolResult> {
    const elapsedMs = startStopwatch();
    const result = await this.guarded(session, query);
    session.record({ tool: PERSON_KPIS_TOOL, outcome: result.outcome, durationMs: elapsedMs(), rows: result.count });
    this.logger.info('tool call finished', {
      operation: 'mcp.tool',
      tool: PERSON_KPIS_TOOL,
      outcome: result.outcome,
      durationMs: elapsedMs(),
      count: result.count,
    });
    return result;
  }

  private async guarded(session: InvestigationSession, query: PersonKpiQuery): Promise<ToolResult> {
    const token = session.actionToken();
    if (!this.available(session) || token === undefined) return rejected('Tool disabled for this profile');
    if (!session.reserveToolCall()) return rejected('The tool call budget of this investigation is exhausted');
    try {
      return await this.fetch(query, session.user.scenarioId, token);
    } catch {
      return { outcome: 'failed', payload: { error: 'The tool failed or timed out' }, count: 0 };
    }
  }

  private async fetch(query: PersonKpiQuery, scenarioId: string | undefined, token: string): Promise<ToolResult> {
    const result = await this.compliance.get(pathOf(query, scenarioId), token);
    if (result.outcome !== 'success') {
      return { outcome: result.outcome, payload: { error: 'Compliance refused the request', status: result.status, ...result.body }, count: 0 };
    }
    const scope = scopeOf(result.data, query.personId);
    return scope === undefined ? rejected('Compliance returned no KPIs for this person') : { outcome: 'success', payload: scope, count: 1 };
  }
}
