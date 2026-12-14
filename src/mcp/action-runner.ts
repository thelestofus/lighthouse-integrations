import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { actionToolNames, type ActionToolName, type RolePolicy } from '../ai/role-policy.js';
import { withoutScenario, type Role } from '../platform/auth/user-context.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { ComplianceClient } from './compliance-client.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';
import { LearningClient, type LearningCall, type LearningResult } from './learning-client.js';
import { ScopedQueryExecutor } from './scoped-query-executor.js';
import { SqlGuard } from './sql-guard.js';

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const COURSE_ID_PATTERN = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,40}$/;
const IDEMPOTENCY_KEY_LENGTH = 40;

type ServiceTool = ActionToolName | 'list_learning_paths' | 'get_ifcam_sync' | 'review_certification_files';

const ACTION_ROLES: Readonly<Record<ServiceTool, readonly Role[]>> = {
  review_certification_files: ['training'],
  get_ifcam_sync: ['training'],
  run_ifcam_sync: ['training'],
  decide_request: ['manager', 'training', 'finance'],
  decide_certification: ['training'],
  accept_recommendations: ['employee', 'manager', 'training'],
  enrol_course: ['employee', 'manager', 'training'],
  send_reminder: ['manager'],
  request_training: ['employee', 'manager', 'training'],
  register_certification: ['employee', 'manager', 'training'],
  mark_notifications_read: ['employee', 'manager', 'training', 'finance'],
  assign_course: ['manager', 'training'],
  list_learning_paths: ['manager', 'training'],
  assign_path: ['manager', 'training'],
  create_path: ['training'],
  create_course: ['training'],
  update_course: ['training'],
  deactivate_course: ['training'],
  update_notification_settings: ['training'],
  set_approvers: ['training'],
};

export type Row = Record<string, unknown>;

export type Summary = (data: unknown) => Record<string, unknown>;

export interface ActionSend {
  readonly method?: 'POST' | 'PUT';
  readonly summary?: Summary;
}

export function rejected(message: string): ToolResult {
  return { outcome: 'rejected', payload: { error: message }, count: 0 };
}

export function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function refusalOf(result: LearningResult): ToolResult {
  return { outcome: result.outcome, payload: { error: 'Lighthouse refused the action', status: result.status, ...result.body }, count: 0 };
}

export function fieldsOf(keys: readonly string[]): Summary {
  return (data) => {
    if (data === null || typeof data !== 'object') return {};
    const record = data as Record<string, unknown>;
    return Object.fromEntries(keys.filter((key) => ['string', 'number', 'boolean'].includes(typeof record[key])).map((key) => [key, record[key]]));
  };
}

@Injectable()
export class ActionRunner {
  constructor(
    private readonly guard: SqlGuard,
    private readonly executor: ScopedQueryExecutor,
    private readonly learning: LearningClient,
    private readonly logger: StructuredLogger,
    private readonly compliance: ComplianceClient,
  ) {}

  available(session: InvestigationSession, tool: ServiceTool): boolean {
    return this.permitted(session.user.role, tool) && session.allowsAction(tool);
  }

  availableFor(role: Role, policy: RolePolicy | undefined, hasUserToken: boolean): ActionToolName[] {
    if (!hasUserToken || policy === undefined) return [];
    return actionToolNames.filter((tool) => policy.tools.includes(tool) && this.permitted(role, tool));
  }

  async run(session: InvestigationSession, tool: ServiceTool, work: (token: string) => Promise<ToolResult>): Promise<ToolResult> {
    const elapsedMs = startStopwatch();
    const result = await this.guarded(session, tool, work);
    session.record({ tool, outcome: result.outcome, durationMs: elapsedMs(), rows: result.count });
    this.logger.info('tool call finished', { operation: 'mcp.tool', tool, outcome: result.outcome, durationMs: elapsedMs(), count: result.count });
    return result;
  }

  async lookup(session: InvestigationSession, sql: string): Promise<Row[]> {
    const validation = this.guard.validate(sql);
    if (!validation.valid) throw new Error('Action lookup refused');
    const { rows } = await this.executor.run(withoutScenario(session.user), validation.sql);
    return rows;
  }

  read(path: string, token: string, timeoutMs?: number): Promise<LearningResult> {
    return this.learning.get(path, token, timeoutMs);
  }

  async send(session: InvestigationSession, tool: ActionToolName, target: string, call: LearningCall, options: ActionSend = {}): Promise<ToolResult> {
    if (!session.isOpen) return rejected('The investigation is closed');
    const result = options.method === 'PUT' ? await this.learning.put(call) : await this.learning.post(call);
    this.logAction(tool, result, target.split(',').length);
    if (result.outcome !== 'success') return refusalOf(result);
    return { outcome: 'success', payload: { done: true, action: tool, target, ...(options.summary?.(result.data) ?? {}) }, count: 1 };
  }

  refused(tool: ActionToolName, result: LearningResult): ToolResult {
    this.logAction(tool, result, 1);
    return refusalOf(result);
  }

  idempotencyKey(session: InvestigationSession, tool: ActionToolName, target: string, decision: string): string {
    return createHash('sha256').update(`${session.investigationId}:${tool}:${target}:${decision}`).digest('hex').slice(0, IDEMPOTENCY_KEY_LENGTH);
  }

  private logAction(tool: ActionToolName, result: LearningResult, targets: number): void {
    this.logger.info('action finished', { operation: 'mcp.action', tool, outcome: result.outcome, status: result.status, targets });
  }

  private permitted(role: Role, tool: ServiceTool): boolean {
    const client = tool === 'get_ifcam_sync' || tool === 'run_ifcam_sync' ? this.compliance : this.learning;
    return client.configured && ACTION_ROLES[tool].includes(role);
  }

  private async guarded(session: InvestigationSession, tool: ServiceTool, work: (token: string) => Promise<ToolResult>): Promise<ToolResult> {
    const token = session.actionToken();
    if (!this.available(session, tool) || token === undefined) return rejected('Action disabled for this profile');
    if (!session.reserveToolCall()) return rejected('The tool call budget of this investigation is exhausted');
    try {
      return await work(token);
    } catch {
      return { outcome: 'failed', payload: { error: 'The action failed or timed out' }, count: 0 };
    }
  }
}
