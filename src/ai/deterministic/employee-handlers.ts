import type { Answer } from '../investigation.types.js';
import { answered } from './answer-format.js';
import { calculationReferenceDate } from './calculation-run.js';
import type { Intent } from './intent-detector.js';
import type { Messages } from './messages.js';
import { queries } from './queries.js';
import { evidenceOf, text, type Row, type RowReader } from './query-runner.js';

const OVERDUE = 'OVERDUE';

export class EmployeeHandlers {
  constructor(
    private readonly runner: RowReader,
    private readonly messages: Messages,
  ) {}

  async handle(intent: Intent): Promise<Answer | undefined> {
    switch (intent.name) {
      case 'MY_PENDING_TRAININGS':
        return this.pendingTrainings();
      case 'MY_NEXT_DEADLINE':
        return this.nextDeadline();
      case 'MY_COMPLIANCE':
        return this.personalCompliance();
      case 'MY_RECOMMENDATIONS':
        return this.recommendations();
      default:
        return undefined;
    }
  }

  private describe(row: Row): string {
    return this.messages.pendingLine(text(row, 'course_title'), this.messages.status(text(row, 'compliance_status')), text(row, 'deadline'));
  }

  private async pendingTrainings(): Promise<Answer> {
    if ((await calculationReferenceDate(this.runner)) === undefined) return answered(this.messages.noCalculation, []);
    const rows = await this.runner.rows(queries.pendingObligations);
    return answered(this.messages.section(this.messages.pendingHeading, rows.map((row) => this.describe(row))), [
      evidenceOf(this.messages.labels.pending, 'obligations', rows),
    ]);
  }

  private async nextDeadline(): Promise<Answer> {
    if ((await calculationReferenceDate(this.runner)) === undefined) return answered(this.messages.noCalculation, []);
    const rows = await this.runner.rows(queries.pendingObligations);
    const upcoming = rows.filter((row) => text(row, 'state') !== OVERDUE);
    const first = upcoming[0];
    if (first === undefined) {
      return answered(this.messages.noNextDeadline(rows.length), [evidenceOf(this.messages.labels.nextDeadline, 'obligations', rows)]);
    }
    const next = upcoming.filter((row) => text(row, 'deadline') === text(first, 'deadline'));
    return answered([this.messages.nextDeadlineHeading(text(first, 'deadline')), ...next.map((row) => this.describe(row))].join('\n'), [
      evidenceOf(this.messages.labels.nextDeadline, 'obligations', next),
    ]);
  }

  private async personalCompliance(): Promise<Answer> {
    const [row] = await this.runner.rows(queries.personalCompliance);
    if (row === undefined) return answered(this.messages.noCalculation, []);
    const counts = row.counts_as_compliant;
    const lines = [
      this.messages.personalStatus(this.messages.status(text(row, 'state')), typeof counts === 'boolean' ? counts : null),
      this.messages.obligationBreakdown(text(row, 'obligations'), text(row, 'compliant'), text(row, 'at_risk'), text(row, 'non_compliant')),
      this.messages.completedCount(text(row, 'completed')),
      this.messages.personalRate(
        row.obligation_rate === null ? null : text(row, 'obligation_rate'),
        text(row, 'obligation_compliant'),
        text(row, 'obligations'),
      ),
    ];
    return answered(lines.join('\n'), [evidenceOf(this.messages.labels.personalCompliance, 'personal_compliance', [row])]);
  }

  private async recommendations(): Promise<Answer> {
    const rows = await this.runner.rows(queries.recommendations);
    const lines = rows.map((row) =>
      this.messages.recommendationLine(text(row, 'course_title'), text(row, 'recommended_by'), text(row, 'assigned_date'), text(row, 'state')),
    );
    return answered(this.messages.list(this.messages.recommendationsHeading, this.messages.noRecommendations, lines), [
      evidenceOf(this.messages.labels.recommendations, 'recommendations', rows),
    ]);
  }
}
