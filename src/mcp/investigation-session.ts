import type { RolePolicy } from '../ai/role-policy.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { MAX_CHARTS, type Chart, type ChartData } from './charts/chart-spec.js';
import { ReturnedEvidence } from './returned-evidence.js';
import type { IfcamSyncReport } from './ifcam-tools.js';
import { RequestTables } from './request-tables.js';

export const PROPOSAL_TOOL_CALLS = 2;

export interface ToolCallRecord {
  readonly tool: string;
  readonly outcome: string;
  readonly durationMs: number;
  readonly rows: number;
}

export class InvestigationSession {
  private readonly records: ToolCallRecord[] = [];
  private readonly listeners: ((call: ToolCallRecord) => void)[] = [];
  private readonly builtCharts: Chart[] = [];
  private reservedToolCalls = 0;
  private open = true;
  readonly returnedEvidence = new ReturnedEvidence();
  readonly requestTables = new RequestTables();
  ifcamSync?: IfcamSyncReport;

  constructor(
    readonly investigationId: string,
    readonly user: UserContext,
    readonly expiresAt: number,
    private maxToolCalls: number,
    readonly policy?: RolePolicy,
    private readonly userToken?: string,
  ) {}

  allowsAction(tool: string): boolean {
    return this.userToken !== undefined && this.policy !== undefined && this.policy.tools.some((name) => name === tool);
  }

  actionToken(): string | undefined {
    return this.isOpen ? this.userToken : undefined;
  }

  allowsTool(tool: string): boolean {
    return this.policy === undefined || this.policy.tools.some((name) => name === tool);
  }

  get toolCalls(): readonly ToolCallRecord[] {
    return this.records;
  }

  get charts(): readonly Chart[] {
    return this.builtCharts;
  }

  get remainingCharts(): number {
    return MAX_CHARTS - this.builtCharts.length;
  }

  get canAddChart(): boolean {
    return this.remainingCharts > 0;
  }

  addChart(chart: ChartData): Chart | undefined {
    if (!this.canAddChart) return undefined;
    const stored = { id: `c${this.builtCharts.length + 1}`, ...chart };
    this.builtCharts.push(stored);
    return stored;
  }

  get isOpen(): boolean {
    return this.open;
  }

  close(): void {
    this.open = false;
  }

  reserveToolCall(): boolean {
    if (this.reservedToolCalls >= this.maxToolCalls) return false;
    this.reservedToolCalls += 1;
    return true;
  }

  grantProposalBudget(): void {
    this.maxToolCalls += PROPOSAL_TOOL_CALLS;
  }

  record(call: ToolCallRecord): void {
    this.records.push(call);
    for (const listener of this.listeners) listener(call);
  }

  onRecord(listener: (call: ToolCallRecord) => void): void {
    this.listeners.push(listener);
  }
}
