import type { Answer } from '../investigation.types.js';
import { answered } from './answer-format.js';
import { calculationReferenceDate } from './calculation-run.js';
import type { Intent } from './intent-detector.js';
import type { Messages } from './messages.js';
import { queries } from './queries.js';
import { evidenceOf, text, type Row, type RowReader } from './query-runner.js';

function rateOrNull(row: Row, column: string): string | null {
  return row[column] === null || row[column] === undefined ? null : text(row, column);
}

export class TeamHandlers {
  constructor(
    private readonly runner: RowReader,
    private readonly messages: Messages,
  ) {}

  async handle(intent: Intent): Promise<Answer | undefined> {
    switch (intent.name) {
      case 'TEAM_AT_RISK':
        return this.guarded(() => this.atRisk());
      case 'TEAM_NON_COMPLIANT':
        return this.guarded(() => this.nonCompliant());
      case 'TEAM_AT_RISK_OR_NON_COMPLIANT':
        return this.guarded(() => this.atRiskAndNonCompliant());
      case 'TEAM_COMPLIANCE':
        return this.teamCompliance();
      default:
        return undefined;
    }
  }

  private async guarded(answer: () => Promise<Answer>): Promise<Answer> {
    return (await calculationReferenceDate(this.runner)) === undefined ? answered(this.messages.noCalculation, []) : answer();
  }

  private async atRisk(): Promise<Answer> {
    const rows = await this.runner.rows(queries.atRiskPeople);
    const lines = rows.map((row) => this.messages.atRiskLine(text(row, 'person_name'), text(row, 'obligations'), text(row, 'earliest_deadline')));
    return answered(this.messages.list(this.messages.teamAtRiskHeading, this.messages.noTeamAtRisk, lines), [
      evidenceOf(this.messages.labels.atRiskPeople, 'people', rows),
    ]);
  }

  private async nonCompliant(): Promise<Answer> {
    const rows = await this.runner.rows(queries.nonCompliantPeople);
    const lines = rows.map((row) =>
      this.messages.nonCompliantLine(text(row, 'person_name'), text(row, 'obligations'), text(row, 'earliest_deadline')),
    );
    return answered(this.messages.list(this.messages.teamNonCompliantHeading, this.messages.noTeamNonCompliant, lines), [
      evidenceOf(this.messages.labels.nonCompliantPeople, 'people', rows),
    ]);
  }

  private async atRiskAndNonCompliant(): Promise<Answer> {
    const atRisk = await this.atRisk();
    const nonCompliant = await this.nonCompliant();
    return answered([atRisk.answer, nonCompliant.answer].join('\n'), [...atRisk.evidence, ...nonCompliant.evidence]);
  }

  private async teamCompliance(): Promise<Answer> {
    const [row] = await this.runner.rows(queries.teamCompliance);
    if (row === undefined) return answered(this.messages.noCalculation, []);
    const evidence = [evidenceOf(this.messages.labels.teamCompliance, 'team_compliance', [row])];
    if (Number(row.people) === 0) return answered(this.messages.noTeam, evidence);
    const lines = [
      this.messages.teamHeading(text(row, 'reference_date')),
      this.messages.teamPeople(text(row, 'people'), text(row, 'compliant_people'), text(row, 'at_risk_people'), text(row, 'non_compliant_people')),
      this.messages.teamRates(
        this.messages.employeeRate(rateOrNull(row, 'employee_rate'), text(row, 'employee_compliant'), text(row, 'employee_total')),
        this.messages.obligationRate(rateOrNull(row, 'obligation_rate'), text(row, 'obligation_compliant'), text(row, 'obligations')),
      ),
      this.messages.obligationBreakdown(
        text(row, 'obligations'),
        text(row, 'compliant_obligations'),
        text(row, 'at_risk_obligations'),
        text(row, 'non_compliant_obligations'),
      ),
    ];
    return answered(lines.join('\n'), evidence);
  }
}
