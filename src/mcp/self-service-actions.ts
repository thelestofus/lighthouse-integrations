import { Injectable } from '@nestjs/common';
import { ActionRunner, COURSE_ID_PATTERN, fieldsOf, rejected } from './action-runner.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';

export interface TrainingRequestInput {
  readonly courseId: string;
  readonly justification: string;
}

export interface CertificationInput {
  readonly name: string;
  readonly issuer: string;
  readonly obtainedDate: string;
  readonly expirationDate: string;
  readonly roleRelevant: boolean;
  readonly evidenceReference: string;
  readonly paid?: boolean;
  readonly costEur?: number;
  readonly justification?: string;
  readonly renewsCertificationId?: string;
}

@Injectable()
export class SelfServiceActions {
  constructor(private readonly runner: ActionRunner) {}

  requestTraining(session: InvestigationSession, input: TrainingRequestInput): Promise<ToolResult> {
    return this.runner.run(session, 'request_training', async (token) => {
      if (!COURSE_ID_PATTERN.test(input.courseId)) return rejected('The course id is not valid');
      if (!input.justification.trim()) return rejected('A training request needs the justification the person gave');
      return this.runner.send(session, 'request_training', input.courseId, {
        path: '/api/learning/requests',
        token,
        body: { courseId: input.courseId, justification: input.justification.trim() },
      }, { summary: fieldsOf(['id', 'stage', 'state']) });
    });
  }

  registerCertification(session: InvestigationSession, input: CertificationInput): Promise<ToolResult> {
    return this.runner.run(session, 'register_certification', async (token) => {
      if (input.expirationDate < input.obtainedDate) return rejected('The expiration date cannot be before the obtained date');
      if (input.paid === true && !(Number(input.costEur) > 0)) return rejected('A paid certification needs the cost the person gave');
      return this.runner.send(session, 'register_certification', input.name, {
        path: '/api/learning/certifications',
        token,
        body: { ...input, paid: input.paid ?? false },
      }, { summary: fieldsOf(['id', 'state']) });
    });
  }

  markNotificationsRead(session: InvestigationSession, notificationIds?: readonly string[]): Promise<ToolResult> {
    return this.runner.run(session, 'mark_notifications_read', (token) =>
      this.runner.send(session, 'mark_notifications_read', notificationIds?.join(',') ?? 'all', {
        path: '/api/learning/notifications/read',
        token,
        body: notificationIds === undefined ? {} : { notificationIds },
      }, { summary: fieldsOf(['marked']) }),
    );
  }
}
