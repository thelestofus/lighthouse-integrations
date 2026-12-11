import type { Answer } from '../investigation.types.js';
import type { Intent } from './intent-detector.js';
import { queries } from './queries.js';
import { evidenceOf, text, type QueryRunner, type Row } from './query-runner.js';

function answered(answer: string, evidence: Answer['evidence']): Answer {
  return { answer, evidence, usage: null };
}

function describeObligation(row: Row): string {
  return `${text(row, 'course_title')} (${text(row, 'state')}, deadline ${text(row, 'deadline')})`;
}

function describePersonObligation(row: Row): string {
  return `${text(row, 'person_name')}: ${describeObligation(row)}`;
}

function summarize(heading: string, empty: string, lines: string[]): string {
  return lines.length === 0 ? empty : [`${heading} ${lines.length}:`, ...lines].join('\n');
}

export class AnalysisHandlers {
  constructor(private readonly runner: QueryRunner) {}

  async handle(intent: Intent): Promise<Answer | undefined> {
    switch (intent.name) {
      case 'MY_OBLIGATIONS':
        return this.myObligations();
      case 'TEAM_AT_RISK':
        return this.teamAtRisk();
      case 'TEAM_DUE_BEFORE':
        return this.teamDueBefore(intent.dueBy ?? '');
      case 'COMPLIANCE_BY_BU':
        return this.complianceByBu();
      case 'UNRESOLVED_IDENTITIES':
        return this.unresolvedIdentities();
      case 'PAID_FOR_COMPLETED':
        return this.paidForCompleted();
      case 'PENDING_FINANCE_REQUESTS':
        return this.pendingFinanceRequests();
      default:
        return undefined;
    }
  }

  private async myObligations(): Promise<Answer> {
    const rows = await this.runner.rows(queries.dueSoonOrOverdue);
    return answered(
      summarize('Your overdue or due soon courses:', 'You have nothing overdue or due soon.', rows.map(describeObligation)),
      [evidenceOf('Overdue or due soon obligations', 'obligations', rows)],
    );
  }

  private async teamAtRisk(): Promise<Answer> {
    const rows = await this.runner.rows(queries.dueSoonOrOverdue);
    return answered(
      summarize('Team members at risk or overdue:', 'Nobody in your team is at risk or overdue.', rows.map(describePersonObligation)),
      [evidenceOf('Team obligations at risk or overdue', 'obligations', rows)],
    );
  }

  private async teamDueBefore(dueBy: string): Promise<Answer> {
    const rows = await this.runner.rows(queries.dueBy(dueBy));
    return answered(
      summarize(`Open courses in your team due by ${dueBy}:`, `Nobody in your team has open courses due by ${dueBy}.`, rows.map(describePersonObligation)),
      [evidenceOf(`Open obligations due by ${dueBy}`, 'obligations', rows)],
    );
  }

  private async complianceByBu(): Promise<Answer> {
    const rows = await this.runner.rows(queries.complianceByBu);
    const lines = rows.map(
      (row) => `${text(row, 'bu')}: ${text(row, 'compliance_rate')}% (${text(row, 'compliant')} of ${text(row, 'total')})`,
    );
    return answered(
      summarize('Official compliance rate by business unit:', 'No compliance data is available.', lines),
      [evidenceOf('Official compliance rate by business unit', 'compliance_by_bu', rows)],
    );
  }

  private async unresolvedIdentities(): Promise<Answer> {
    const rows = await this.runner.rows(queries.unresolvedIdentities);
    const lines = rows.map((row) => `${text(row, 'source')} ${text(row, 'reference')} (since ${text(row, 'detected_on')})`);
    return answered(
      summarize('Unresolved identities:', 'There are no unresolved identities.', lines),
      [evidenceOf('Unresolved identities', 'identity_issues', rows)],
    );
  }

  private async paidForCompleted(): Promise<Answer> {
    const rows = await this.runner.rows(queries.paidForCompleted);
    const lines = rows.map(
      (row) => `${text(row, 'person_name')}: ${text(row, 'course_title')} (${text(row, 'stage')}, ${text(row, 'state')}, EUR ${text(row, 'cost_eur')})`,
    );
    return answered(
      summarize('Paid requests for courses already completed:', 'No paid request is for a course already completed.', lines),
      [evidenceOf('Paid requests for completed courses', 'paid_requests_already_completed', rows)],
    );
  }

  private async pendingFinanceRequests(): Promise<Answer> {
    const rows = await this.runner.rows(queries.pendingFinance);
    const lines = rows.map(
      (row) => `${text(row, 'course_title')} requested by ${text(row, 'person_name')} (EUR ${text(row, 'cost_eur')})`,
    );
    return answered(
      summarize('Paid requests pending at the finance stage:', 'No paid request is pending at the finance stage.', lines),
      [evidenceOf('Paid requests pending at finance', 'paid_requests', rows)],
    );
  }
}
