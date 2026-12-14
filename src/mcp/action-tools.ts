import { Injectable } from '@nestjs/common';
import { decisionStageOf } from '../ai/decision-stage.js';
import type { ActionToolName, RolePolicy } from '../ai/role-policy.js';
import type { Role } from '../platform/auth/user-context.js';
import { ActionRunner, fieldsOf, ID_PATTERN, literal, rejected } from './action-runner.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';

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
  readonly allOverduePeople?: number;
  readonly recipients?: readonly { readonly personId: string; readonly courseIds: readonly string[] }[];
}

@Injectable()
export class ActionTools {
  constructor(private readonly runner: ActionRunner) {}

  available(session: InvestigationSession, tool: ActionToolName): boolean {
    return this.runner.available(session, tool);
  }

  availableFor(role: Role, policy: RolePolicy | undefined, hasUserToken: boolean): ActionToolName[] {
    return this.runner.availableFor(role, policy, hasUserToken);
  }

  decideRequest(session: InvestigationSession, input: RequestDecisionInput): Promise<ToolResult> {
    return this.runner.run(session, 'decide_request', async (token) => {
      if (!ID_PATTERN.test(input.requestId)) return rejected('The request id is not valid');
      if (input.decision === 'REJECT' && !input.comment?.trim()) return rejected('A rejection needs a reason in the comment');
      const [row] = await this.runner.lookup(session, `select stage, version from analytics.training_requests where id = ${literal(input.requestId)}`);
      if (row === undefined) return rejected(`Request ${input.requestId} is not visible to this profile`);
      const stage = decisionStageOf(session.user.role);
      if (row.stage !== stage) return rejected(`Request ${input.requestId} is not waiting for this profile`);
      return this.runner.send(session, 'decide_request', input.requestId, {
        path: `/api/learning/requests/${encodeURIComponent(input.requestId)}/decisions`,
        token,
        body: { decision: input.decision, comment: input.comment ?? '', expectedStage: stage, expectedVersion: Number(row.version) },
        idempotencyKey: this.runner.idempotencyKey(session, 'decide_request', input.requestId, input.decision),
      });
    });
  }

  decideCertification(session: InvestigationSession, input: CertificationDecisionInput): Promise<ToolResult> {
    return this.runner.run(session, 'decide_certification', async (token) => {
      if (!ID_PATTERN.test(input.certificationId)) return rejected('The certification id is not valid');
      if (input.decision === 'REJECT' && !input.comment?.trim()) return rejected('A rejection needs a reason in the comment');
      const [row] = await this.runner.lookup(session, `select version from analytics.certifications where id::text = ${literal(input.certificationId)}`);
      if (row === undefined) return rejected(`Certification ${input.certificationId} is not visible to this profile`);
      return this.runner.send(session, 'decide_certification', input.certificationId, {
        path: `/api/learning/certifications/${encodeURIComponent(input.certificationId)}/decisions`,
        token,
        body: { decision: input.decision, comment: input.comment ?? '', expectedVersion: Number(row.version) },
        idempotencyKey: this.runner.idempotencyKey(session, 'decide_certification', input.certificationId, input.decision),
      });
    });
  }

  acceptRecommendations(session: InvestigationSession, assignmentIds: readonly string[]): Promise<ToolResult> {
    return this.runner.run(session, 'accept_recommendations', async (token) => {
      if (!assignmentIds.every((id) => ID_PATTERN.test(id))) return rejected('An assignment id is not valid');
      const list = assignmentIds.map(literal).join(', ');
      const rows = await this.runner.lookup(session, `select id from analytics.recommendations where id::text in (${list})`);
      const visible = new Set(rows.map((row) => String(row.id)));
      const missing = assignmentIds.filter((id) => !visible.has(id));
      if (missing.length > 0) return rejected(`Recommendations not visible to this profile: ${missing.join(', ')}`);
      return this.runner.send(session, 'accept_recommendations', assignmentIds.join(','), {
        path: '/api/learning/assignments/accept',
        token,
        body: { assignmentIds },
      });
    });
  }

  enrolCourse(session: InvestigationSession, courseId: string): Promise<ToolResult> {
    return this.runner.run(session, 'enrol_course', async (token) => {
      if (!ID_PATTERN.test(courseId)) return rejected('The course id is not valid');
      const [row] = await this.runner.lookup(session, `select can_self_enrol from analytics.courses where id = ${literal(courseId)}`);
      if (row === undefined) return rejected(`Course ${courseId} does not exist`);
      if (row.can_self_enrol !== true) return rejected(`Course ${courseId} is not open for self-enrolment for this person`);
      return this.runner.send(session, 'enrol_course', courseId, {
        path: '/api/learning/enrolments',
        token,
        body: { courseId },
      });
    });
  }

  sendReminder(session: InvestigationSession, input: ReminderInput): Promise<ToolResult> {
    return this.runner.run(session, 'send_reminder', async (token) => {
      const { dueBy, message, allOverduePeople, recipients } = input;
      if (allOverduePeople !== undefined && recipients !== undefined) return rejected('Select only one reminder audience');
      if (allOverduePeople !== undefined) {
        const body = { dueBy, message, expectedPeople: allOverduePeople };
        return this.runner.send(session, 'send_reminder', 'all_overdue', {
          path: '/api/learning/reminders/overdue',
          token,
          body,
          idempotencyKey: this.runner.idempotencyKey(session, 'send_reminder', JSON.stringify(body), 'SEND'),
        }, { summary: fieldsOf(['sent', 'alreadyNotified', 'batches']) });
      }
      if (!recipients?.length) return rejected('Select a reminder audience');
      return this.runner.send(session, 'send_reminder', recipients.map((recipient) => recipient.personId).join(','), {
        path: '/api/learning/reminders',
        token,
        body: input,
        idempotencyKey: this.runner.idempotencyKey(session, 'send_reminder', JSON.stringify(input), 'SEND'),
      });
    });
  }
}
