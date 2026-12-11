import type { UserContext } from '../platform/auth/user-context.js';
import { ReturnedEvidence } from './returned-evidence.js';

export const PROPOSAL_TOOL_CALLS = 2;

export interface ToolCallRecord {
  readonly tool: string;
  readonly outcome: string;
  readonly durationMs: number;
  readonly rows: number;
}

export class InvestigationSession {
  private readonly records: ToolCallRecord[] = [];
  private reservedToolCalls = 0;
  private open = true;
  readonly returnedEvidence = new ReturnedEvidence();

  constructor(
    readonly investigationId: string,
    readonly user: UserContext,
    readonly expiresAt: number,
    private maxToolCalls: number,
  ) {}

  get toolCalls(): readonly ToolCallRecord[] {
    return this.records;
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
  }
}
