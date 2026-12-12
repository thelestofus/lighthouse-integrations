import type { Answer } from '../investigation.types.js';
import { answered } from './answer-format.js';
import type { Intent } from './intent-detector.js';
import type { Messages } from './messages.js';
import { queries } from './queries.js';
import { evidenceOf, text, type RowReader, type Row } from './query-runner.js';

type ObligationFocus = 'both' | 'overdue' | 'dueSoon';

const RANKING_SHOWN = 10;
const OVERDUE = 'OVERDUE';

const EVIDENCE_LABEL: Record<ObligationFocus, (messages: Messages) => string> = {
  both: (messages) => messages.labels.overdueOrDueSoon,
  overdue: (messages) => messages.labels.overdueOnly,
  dueSoon: (messages) => messages.labels.dueSoonOnly,
};

export class AnalysisHandlers {
  constructor(
    private readonly runner: RowReader,
    private readonly messages: Messages,
  ) {}

  async handle(intent: Intent): Promise<Answer | undefined> {
    switch (intent.name) {
      case 'MY_OBLIGATIONS':
        return this.myObligations('both');
      case 'MY_OVERDUE':
        return this.myObligations('overdue');
      case 'MY_DUE_SOON':
        return this.myObligations('dueSoon');
      case 'TEAM_AT_RISK':
        return this.teamAtRisk();
      case 'TEAM_OVERDUE_RANKING':
        return this.teamOverdueRanking();
      case 'TEAM_DUE_BEFORE':
        return this.teamDueBefore(intent.dueBy ?? '');
      case 'UNRESOLVED_IDENTITIES':
        return this.unresolvedIdentities();
      case 'PAID_FOR_COMPLETED':
        return this.paidForCompleted();
      default:
        return undefined;
    }
  }

  private describeObligation(row: Row): string {
    return this.messages.obligation(text(row, 'course_title'), text(row, 'state'), text(row, 'deadline'));
  }

  private describePersonObligation(row: Row): string {
    return `${text(row, 'person_name')}: ${this.describeObligation(row)}`;
  }

  private async myObligations(focus: ObligationFocus): Promise<Answer> {
    const rows = await this.runner.rows(queries.dueSoonOrOverdue);
    const overdue = rows.filter((row) => text(row, 'state') === OVERDUE);
    const dueSoon = rows.filter((row) => text(row, 'state') !== OVERDUE);
    const sections = [
      ...(focus === 'dueSoon' ? [] : [{ label: this.messages.overdue, rows: overdue }]),
      ...(focus === 'overdue' ? [] : [{ label: this.messages.dueSoon, rows: dueSoon }]),
    ];
    return answered(
      sections.map((section) => this.messages.section(section.label, section.rows.map((row) => this.describeObligation(row)))).join('\n'),
      [evidenceOf(EVIDENCE_LABEL[focus](this.messages), 'obligations', sections.flatMap((section) => section.rows))],
    );
  }

  private async teamAtRisk(): Promise<Answer> {
    const rows = await this.runner.rows(queries.dueSoonOrOverdue);
    return answered(
      this.messages.list(this.messages.teamAtRisk, this.messages.noTeamAtRisk, rows.map((row) => this.describePersonObligation(row))),
      [evidenceOf(this.messages.labels.teamAtRisk, 'obligations', rows)],
    );
  }

  private async teamOverdueRanking(): Promise<Answer> {
    const rows = await this.runner.rows(queries.overdueRanking);
    const shown = rows.slice(0, RANKING_SHOWN);
    const lines = shown.map((row, index) =>
      this.messages.rankingLine(index + 1, text(row, 'person_name'), text(row, 'overdue'), text(row, 'earliest_deadline')),
    );
    const answer =
      rows.length === 0 ? this.messages.noRanking : [this.messages.ranking(shown.length, rows.length), ...lines].join('\n');
    return answered(answer, [evidenceOf(this.messages.labels.ranking, 'obligations', rows)]);
  }

  private async teamDueBefore(dueBy: string): Promise<Answer> {
    const rows = await this.runner.rows(queries.dueBy(dueBy));
    return answered(
      this.messages.list(
        this.messages.teamDueBefore(dueBy),
        this.messages.noTeamDueBefore(dueBy),
        rows.map((row) => this.describePersonObligation(row)),
      ),
      [evidenceOf(this.messages.labels.dueBy(dueBy), 'obligations', rows)],
    );
  }

  private async unresolvedIdentities(): Promise<Answer> {
    const rows = await this.runner.rows(queries.unresolvedIdentities);
    const lines = rows.map((row) =>
      this.messages.unresolvedLine(text(row, 'source'), text(row, 'reference'), text(row, 'detected_on')),
    );
    return answered(
      this.messages.list(this.messages.unresolvedHeading, this.messages.noUnresolved, lines),
      [evidenceOf(this.messages.labels.unresolved, 'identity_issues', rows)],
    );
  }

  private async paidForCompleted(): Promise<Answer> {
    const rows = await this.runner.rows(queries.paidForCompleted);
    const lines = rows.map((row) =>
      this.messages.paidCompletedLine(
        text(row, 'person_name'),
        text(row, 'course_title'),
        text(row, 'stage'),
        text(row, 'state'),
        text(row, 'cost_eur'),
      ),
    );
    return answered(
      this.messages.list(this.messages.paidCompletedHeading, this.messages.noPaidCompleted, lines),
      [evidenceOf(this.messages.labels.paidCompleted, 'paid_requests_already_completed', rows)],
    );
  }
}
