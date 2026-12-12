import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { decisionStageOf } from '../ai/decision-stage.js';
import type { ActionToolName } from '../ai/role-policy.js';
import type { Role } from '../platform/auth/user-context.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';
import { LearningClient, type LearningCall } from './learning-client.js';
import { ScopedQueryExecutor } from './scoped-query-executor.js';
import { SqlGuard } from './sql-guard.js';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const IDEMPOTENCY_KEY_LENGTH = 40;

const ACTION_ROLES: Readonly<Record<ActionToolName, readonly Role[]>> = {
  decide_request: ['manager', 'training', 'finance'],
  decide_certification: ['training'],
  accept_recommendations: ['employee', 'manager', 'training'],
  enrol_course: ['employee', 'manager', 'training'],
  send_reminder: ['manager'],
};

export interface RequestDecisionInput {
  readonly requestId: string;
  readonly decision: 'APPROVE' | 'REJECT';
  readonly comment?: string;
}

export interface CertificationDecisionInput {
  readonly certificationId: string;
  readonly decision: 'VALIDATE' | 'REJECT';
  readonly comment?: string;
}

export interface ReminderInput {
  readonly dueBy: string;
  readonly message: string;
  readonly recipients: readonly { readonly personId: string; readonly courseIds: readonly string[] }[];
}

type Row = Record<string, unknown>;

function rejected(message: string): ToolResult {
  return { outcome: 'rejected', payload: { error: message }, count: 0 };
}

function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

@Injectable()
export class ActionTools {
  constructor(
    private readonly guard: SqlGuard,
    private readonly executor: ScopedQueryExecutor,
    private readonly learning: LearningClient,
    private readonly logger: StructuredLogger,
  ) {}

  available(session: InvestigationSession, tool: ActionToolName): boolean {
    return this.learning.configured && ACTION_ROLES[tool].includes(session.user.role) && session.allowsAction(tool);
  }

  decideRequest(session: InvestigationSession, input: RequestDecisionInput): Promise<ToolResult> {
    return this.execute(session, 'decide_request', async (token) => {
      if (!ID_PATTERN.test(input.requestId)) return rejected('The request id is not valid');
      if (input.decision === 'REJECT' && !input.comment?.trim()) return rejected('A rejection needs a reason in the comment');
      const [row] = await this.query(session, `select stage, version from analytics.training_requests where id = ${literal(input.requestId)}`);
      if (row === undefined) return rejected(`Request ${input.requestId} is not visible to this profile`);
      const stage = decisionStageOf(session.user.role);
      if (row.stage !== stage) return rejected(`Request ${input.requestId} is not waiting for this profile`);
      return this.send('decide_request', input.requestId, {
        path: `/api/learning/requests/${encodeURIComponent(input.requestId)}/decisions`,
        token,
        body: { decision: input.decision, comment: input.comment ?? '', expectedStage: stage, expectedVersion: Number(row.version) },
        idempotencyKey: this.idempotencyKey(session, 'decide_request', input.requestId, input.decision),
      });
    });
  }

  decideCertification(session: InvestigationSession, input: CertificationDecisionInput): Promise<ToolResult> {
    return this.execute(session, 'decide_certification', async (token) => {
      if (!ID_PATTERN.test(input.certificationId)) return rejected('The certification id is not valid');
      if (input.decision === 'REJECT' && !input.comment?.trim()) return rejected('A rejection needs a reason in the comment');
      const [row] = await this.query(session, `select version from analytics.certifications where id::text = ${literal(input.certificationId)}`);
      if (row === undefined) return rejected(`Certification ${input.certificationId} is not visible to this profile`);
      return this.send('decide_certification', input.certificationId, {
        path: `/api/learning/certifications/${encodeURIComponent(input.certificationId)}/decisions`,
        token,
        body: { decision: input.decision, comment: input.comment ?? '', expectedVersion: Number(row.version) },
        idempotencyKey: this.idempotencyKey(session, 'decide_certification', input.certificationId, input.decision),
      });
    });
  }

  acceptRecommendations(session: InvestigationSession, assignmentIds: readonly string[]): Promise<ToolResult> {
    return this.execute(session, 'accept_recommendations', async (token) => {
      if (!assignmentIds.every((id) => ID_PATTERN.test(id))) return rejected('An assignment id is not valid');
      const list = assignmentIds.map(literal).join(', ');
      const rows = await this.query(session, `select id from analytics.recommendations where id::text in (${list})`);
      const visible = new Set(rows.map((row) => String(row.id)));
      const missing = assignmentIds.filter((id) => !visible.has(id));
      if (missing.length > 0) return rejected(`Recommendations not visible to this profile: ${missing.join(', ')}`);
      return this.send('accept_recommendations', assignmentIds.join(','), {
        path: '/api/learning/assignments/accept',
        token,
        body: { assignmentIds },
      });
    });
  }

  enrolCourse(session: InvestigationSession, courseId: string): Promise<ToolResult> {
    return this.execute(session, 'enrol_course', async (token) => {
      if (!ID_PATTERN.test(courseId)) return rejected('The course id is not valid');
      const [row] = await this.query(session, `select can_self_enrol from analytics.courses where id = ${literal(courseId)}`);
      if (row === undefined) return rejected(`Course ${courseId} does not exist`);
      if (row.can_self_enrol !== true) return rejected(`Course ${courseId} is not open for self-enrolment for this person`);
      return this.send('enrol_course', courseId, {
        path: '/api/learning/enrolments',
        token,
        body: { courseId },
      });
    });
  }

  sendReminder(session: InvestigationSession, input: ReminderInput): Promise<ToolResult> {
    return this.execute(session, 'send_reminder', (token) =>
      this.send('send_reminder', input.recipients.map((recipient) => recipient.personId).join(','), {
        path: '/api/learning/reminders',
        token,
        body: input,
        idempotencyKey: this.idempotencyKey(session, 'send_reminder', JSON.stringify(input), 'SEND'),
      }),
    );
  }

  private async query(session: InvestigationSession, sql: string): Promise<Row[]> {
    const validation = this.guard.validate(sql);
    if (!validation.valid) throw new Error('Action lookup refused');
    const { rows } = await this.executor.run(session.user, validation.sql);
    return rows;
  }

  private async send(tool: ActionToolName, target: string, call: LearningCall): Promise<ToolResult> {
    const result = await this.learning.post(call);
    this.logger.info('action finished', {
      operation: 'mcp.action',
      tool,
      outcome: result.outcome,
      status: result.status,
      targets: target.split(',').length,
    });
    return {
      outcome: result.outcome,
      payload: result.outcome === 'success' ? { done: true, action: tool, target } : { error: 'Lighthouse refused the action', status: result.status, ...result.body },
      count: result.outcome === 'success' ? 1 : 0,
    };
  }

  private idempotencyKey(session: InvestigationSession, tool: ActionToolName, target: string, decision: string): string {
    return createHash('sha256').update(`${session.investigationId}:${tool}:${target}:${decision}`).digest('hex').slice(0, IDEMPOTENCY_KEY_LENGTH);
  }

  private async execute(session: InvestigationSession, tool: ActionToolName, work: (token: string) => Promise<ToolResult>): Promise<ToolResult> {
    const elapsedMs = startStopwatch();
    const result = await this.guarded(session, tool, work);
    session.record({ tool, outcome: result.outcome, durationMs: elapsedMs(), rows: result.count });
    this.logger.info('tool call finished', { operation: 'mcp.tool', tool, outcome: result.outcome, durationMs: elapsedMs(), count: result.count });
    return result;
  }

  private async guarded(session: InvestigationSession, tool: ActionToolName, work: (token: string) => Promise<ToolResult>): Promise<ToolResult> {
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
