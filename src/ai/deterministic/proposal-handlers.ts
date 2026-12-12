import type { Role } from '../../platform/auth/user-context.js';
import { decisionStageOf } from '../decision-stage.js';
import type {
  Answer,
  CertificationReviewProposal,
  PaidRequestReviewProposal,
  RecommendationTarget,
  ReminderRecipient,
  RequestDecisionTarget,
} from '../investigation.types.js';
import { euro, markdownTable } from './answer-format.js';
import type { RolePolicy } from '../role-policy.js';
import type { Intent, IntentName } from './intent-detector.js';
import type { Messages } from './messages.js';
import { queries } from './queries.js';
import { evidenceOf, text, type RowReader, type Row } from './query-runner.js';

const PENDING_VALIDATION = 'PENDING_VALIDATION';
const FINANCE_STAGE = 'FINANCE';
const PENDING = 'PENDING';

const skillByIntent: Partial<Record<IntentName, RolePolicy['skills'][number]>> = {
  REMIND_TEAM: 'REMINDER',
  ACCEPT_RECOMMENDATIONS: 'ACCEPT_RECOMMENDATIONS',
  REVIEW_CERTIFICATION: 'CERTIFICATION_REVIEW',
  REVIEW_PAID_REQUEST: 'PAID_REQUEST_REVIEW',
  DECIDE_REQUESTS: 'REQUEST_DECISIONS',
  MANAGER_PENDING_REQUESTS: 'REQUEST_DECISIONS',
};

function groupByPerson(rows: Row[]): ReminderRecipient[] {
  const recipients = new Map<string, ReminderRecipient>();
  for (const row of rows) {
    const personId = text(row, 'person_id');
    const recipient = recipients.get(personId) ?? {
      personId,
      displayName: text(row, 'person_name'),
      courses: [],
    };
    recipient.courses.push({
      obligationId: text(row, 'id'),
      courseId: text(row, 'course_id'),
      title: text(row, 'course_title'),
      deadline: text(row, 'deadline'),
      state: text(row, 'state'),
      version: Number(row.version),
    });
    recipients.set(personId, recipient);
  }
  return [...recipients.values()];
}

function recommendationTarget(row: Row): RecommendationTarget {
  return {
    assignmentId: text(row, 'id'),
    courseId: text(row, 'course_id'),
    title: text(row, 'course_title'),
    recommendedBy: text(row, 'recommended_by'),
    version: Number(row.version),
  };
}

function requestDecisionTarget(row: Row): RequestDecisionTarget {
  return {
    requestId: text(row, 'id'),
    personName: text(row, 'person_name'),
    courseTitle: text(row, 'course_title'),
    costEur: Number(row.cost_eur),
    stage: text(row, 'stage'),
    version: Number(row.version),
  };
}

export class ProposalHandlers {
  constructor(
    private readonly runner: RowReader,
    private readonly today: string,
    private readonly messages: Messages,
    private readonly role: Role,
  ) {}

  async handle(intent: Intent, policy?: RolePolicy): Promise<Answer | undefined> {
    const skill = skillByIntent[intent.name];
    if (policy && skill && !policy.skills.includes(skill)) return undefined;
    switch (intent.name) {
      case 'REMIND_TEAM':
        return this.reminder(intent.dueBy ?? '');
      case 'ACCEPT_RECOMMENDATIONS':
        return this.acceptRecommendations();
      case 'REVIEW_CERTIFICATION':
        return this.reviewCertification(intent.targetId ?? '');
      case 'REVIEW_PAID_REQUEST':
        return this.reviewPaidRequest(intent.targetId ?? '');
      case 'DECIDE_REQUESTS':
      case 'MANAGER_PENDING_REQUESTS':
        return this.requestDecisions();
      default:
        return undefined;
    }
  }

  private async requestDecisions(): Promise<Answer | undefined> {
    const stage = decisionStageOf(this.role);
    if (stage === undefined) return undefined;
    const rows = await this.runner.rows(queries.requestsToDecide(stage));
    const evidence = [evidenceOf(`Requests waiting for ${stage}`, 'training_requests', rows)];
    if (rows.length === 0) return { answer: this.messages.noRequestsToDecide(stage), evidence, usage: null };
    const table = markdownTable(
      this.messages.decisionColumns,
      rows.map((row) => [text(row, 'id'), text(row, 'person_name'), text(row, 'course_title'), `EUR ${euro(row.cost_eur)}`]),
    );
    return {
      answer: [this.messages.requestsToDecide(rows.length, stage), table].join('\n\n'),
      evidence,
      usage: null,
      proposal: { type: 'REQUEST_DECISIONS', stage, requests: rows.map(requestDecisionTarget) },
    };
  }

  private async reminder(dueBy: string): Promise<Answer> {
    const rows = await this.runner.rows(queries.dueBy(dueBy));
    const recipients = groupByPerson(rows);
    return {
      answer: this.messages.reminderPrepared(recipients.length, dueBy),
      evidence: [evidenceOf(`Open obligations due by ${dueBy}`, 'obligations', rows)],
      usage: null,
      proposal: { type: 'REMINDER', dueBy, recipients, message: this.messages.reminderMessage(dueBy) },
    };
  }

  private async acceptRecommendations(): Promise<Answer> {
    const rows = await this.runner.rows(queries.pendingRecommendations);
    const assignments = rows.map(recommendationTarget);
    return {
      answer: this.messages.acceptancePrepared(assignments.length),
      evidence: [evidenceOf('Pending recommendations', 'recommendations', rows)],
      usage: null,
      proposal: { type: 'ACCEPT_RECOMMENDATIONS', assignments },
    };
  }

  private async reviewCertification(certificationId: string): Promise<Answer> {
    const rows = await this.runner.rows(queries.certification(certificationId));
    const proposal = this.certificationReview(certificationId, rows[0]);
    return {
      answer: [`Review of certification ${certificationId}:`, ...proposal.findings].join('\n'),
      evidence: [evidenceOf('Certification under review', 'certifications', rows)],
      usage: null,
      proposal,
    };
  }

  private certificationReview(certificationId: string, row: Row | undefined): CertificationReviewProposal {
    if (row === undefined) {
      return {
        type: 'CERTIFICATION_REVIEW',
        certificationId,
        version: null,
        findings: ['The certification was not found in your scope.'],
        canValidate: false,
      };
    }
    const expired = text(row, 'expires_on') !== '' && text(row, 'expires_on') < this.today;
    const evidenceCount = Number(row.evidence_count);
    const status = text(row, 'status');
    return {
      type: 'CERTIFICATION_REVIEW',
      certificationId,
      version: Number(row.version),
      findings: [
        `Status is ${status}.`,
        `Evidence documents attached: ${evidenceCount}.`,
        expired ? `The certification expired on ${text(row, 'expires_on')}.` : 'The certification has not expired.',
      ],
      canValidate: status === PENDING_VALIDATION && evidenceCount > 0 && !expired,
    };
  }

  private async reviewPaidRequest(requestId: string): Promise<Answer> {
    const rows = await this.runner.rows(queries.paidRequest(requestId));
    const proposal = this.paidRequestReview(requestId, rows[0]);
    return {
      answer: [`Review of paid request ${requestId}:`, ...proposal.findings].join('\n'),
      evidence: [evidenceOf('Paid request under review', 'paid_requests', rows)],
      usage: null,
      proposal,
    };
  }

  private paidRequestReview(requestId: string, row: Row | undefined): PaidRequestReviewProposal {
    if (row === undefined) {
      return {
        type: 'PAID_REQUEST_REVIEW',
        requestId,
        version: null,
        stage: null,
        costEur: null,
        findings: ['The paid request was not found in your scope.'],
        canDecide: false,
      };
    }
    const stage = text(row, 'stage');
    const status = text(row, 'state');
    const alreadyCompleted = row.already_completed === true;
    return {
      type: 'PAID_REQUEST_REVIEW',
      requestId,
      version: Number(row.version),
      stage,
      costEur: Number(row.cost_eur),
      findings: [
        `The request is at stage ${stage} with status ${status}.`,
        `Cost is EUR ${text(row, 'cost_eur')}.`,
        alreadyCompleted
          ? 'The person already completed this course.'
          : 'The person has not completed this course before.',
      ],
      canDecide: stage === FINANCE_STAGE && status === PENDING && !alreadyCompleted,
    };
  }
}
