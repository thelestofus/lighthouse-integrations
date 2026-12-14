import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ActionRunner, rejected } from './action-runner.js';
import { ComplianceClient } from './compliance-client.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';

const BASE = '/api/compliance/ifcam/syncs';
const BASELINE = '00000000-0000-0000-0000-000000000001';
const MAX_HISTORY_PAGES = 10;
const count = z.number().int().nonnegative();
const counts = z.record(z.string(), count);
const summary = z.object({
  id: z.guid(),
  scenarioId: z.guid(),
  status: z.literal('COMPLETED'),
  referenceDate: z.iso.date(),
  createdAt: z.iso.datetime({ offset: true }),
  kept: count,
  added: count,
  removed: count,
  modifiedRecords: count,
  fieldChanges: count,
  exceptions: count,
  quarantined: count,
  changesByField: counts,
  causes: counts,
});
const history = z.object({ items: z.array(summary), totalPages: count });
const detail = z.object({
  summary: z.object({ id: z.guid() }),
  exceptionList: z.array(z.object({ code: z.string().regex(/^[A-Z0-9_]+$/) })),
});
type Summary = z.infer<typeof summary>;

export interface IfcamSyncReport {
  readonly current: Summary;
  readonly previous: Summary | null;
  readonly historyComplete: boolean;
  readonly exceptionsByCode: Record<string, number> | null;
  readonly executed: boolean;
}

function resultOf(report: IfcamSyncReport): ToolResult {
  return {
    outcome: 'success',
    count: 1,
    payload: {
      ...(report.executed ? { done: true, action: 'run_ifcam_sync' } : {}),
      ...report,
      downloads: ['directory.csv', 'change-report.csv'],
      presentation: 'The app displays the comparison and download buttons. Null exception breakdown or incomplete history means unavailable, not zero.',
    },
  };
}

function unavailable(message: string): ToolResult {
  return { outcome: 'failed', count: 0, payload: { error: message } };
}

@Injectable()
export class IfcamTools {
  private readonly runs = new WeakMap<InvestigationSession, Promise<ToolResult>>();

  constructor(private readonly runner: ActionRunner, private readonly compliance: ComplianceClient) {}

  run(session: InvestigationSession): Promise<ToolResult> {
    return this.runner.run(session, 'run_ifcam_sync', (token) => {
      const existing = this.runs.get(session);
      if (existing) return existing;
      const execution = this.execute(session, token);
      this.runs.set(session, execution);
      return execution;
    });
  }

  latest(session: InvestigationSession): Promise<ToolResult> {
    return this.runner.run(session, 'get_ifcam_sync', async (token) => {
      if (session.ifcamSync) return resultOf(session.ifcamSync);
      const { current, previous, complete } = await this.recent(session, token);
      if (!current) return complete ? rejected('No IFCAM sync exists for this scenario') : unavailable('IFCAM history unavailable');
      const report = { current, previous, historyComplete: complete, exceptionsByCode: await this.exceptions(current, token), executed: false };
      session.ifcamSync ??= report;
      return resultOf(report);
    });
  }

  private async execute(session: InvestigationSession, token: string): Promise<ToolResult> {
    const scenarioId = session.user.scenarioId ?? BASELINE;
    const unconfirmed = 'IFCAM execution could not be confirmed. Check history before retrying.';
    let response;
    try {
      response = await this.compliance.post(BASE, token, { scenarioId });
    } catch {
      return unavailable(unconfirmed);
    }
    if (response.outcome === 'rejected') return rejected('Compliance refused the IFCAM sync (HTTP ' + response.status + ')');
    const parsed = summary.safeParse(response.data);
    if (response.outcome !== 'success' || !parsed.success || parsed.data.scenarioId !== scenarioId) return unavailable(unconfirmed);
    const current = parsed.data;
    const [prior, exceptionsByCode] = await Promise.all([this.recent(session, token, current.id), this.exceptions(current, token)]);
    session.ifcamSync = { current, previous: prior.previous, historyComplete: prior.complete, exceptionsByCode, executed: true };
    return resultOf(session.ifcamSync);
  }

  private async recent(session: InvestigationSession, token: string, anchor?: string) {
    const scenario = session.user.scenarioId ?? BASELINE;
    let current: Summary | undefined;
    const incomplete = () => ({ current, previous: null, complete: false });
    for (let page = 0; page < MAX_HISTORY_PAGES && session.isOpen; page++) {
      const response = await this.compliance.get(BASE + '?page=' + page + '&size=100', token).catch(() => undefined);
      if (response?.outcome !== 'success') return incomplete();
      const parsed = history.safeParse(response.data);
      if (!parsed.success) return incomplete();
      for (const run of parsed.data.items) {
        if (run.scenarioId !== scenario) continue;
        if (current && run.id !== current.id) return { current, previous: run, complete: true };
        if (!anchor || run.id === anchor) current = run;
      }
      if (page + 1 >= parsed.data.totalPages) return { current, previous: null, complete: !anchor || !!current };
    }
    return incomplete();
  }

  private async exceptions(current: Summary, token: string): Promise<Record<string, number> | null> {
    if (!current.exceptions) return {};
    const response = await this.compliance.get(BASE + '/' + current.id, token).catch(() => undefined);
    if (response?.outcome !== 'success') return null;
    const parsed = detail.safeParse(response.data);
    if (!parsed.success || parsed.data.summary.id !== current.id || parsed.data.exceptionList.length !== current.exceptions) return null;
    const totals: Record<string, number> = {};
    for (const { code } of parsed.data.exceptionList) totals[code] = (totals[code] ?? 0) + 1;
    return totals;
  }
}
