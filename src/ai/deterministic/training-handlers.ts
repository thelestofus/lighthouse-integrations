import { closestTerm, type TermMatch } from '../../platform/text/term-matcher.js';
import type { Answer } from '../investigation.types.js';
import { answered, euro } from './answer-format.js';
import type { Intent, PersonState } from './intent-detector.js';
import type { Messages } from './messages.js';
import { queries } from './queries.js';
import { calculationReferenceDate } from './calculation-run.js';
import { evidenceOf, text, type RowReader, type Row } from './query-runner.js';

const STATE_TOTALS: Readonly<Record<PersonState, string>> = { NON_COMPLIANT: 'non_compliant', AT_RISK: 'at_risk', COMPLIANT: 'compliant' };

function rateOrNull(row: Row, column: string): string | null {
  return row[column] === null || row[column] === undefined ? null : text(row, column);
}

export class TrainingHandlers {
  constructor(
    private readonly runner: RowReader,
    private readonly messages: Messages,
  ) {}

  async handle(intent: Intent): Promise<Answer | undefined> {
    switch (intent.name) {
      case 'COMPLIANCE_BY_BU':
        return this.complianceByBu();
      case 'BU_PEOPLE':
        return this.businessUnitPeople(intent);
      case 'REQUESTS_AT_TRAINING':
        return this.requestsAtTraining();
      case 'REQUESTS_BY_BU':
        return this.requestsByBusinessUnit();
      case 'IFCAM_LAST_SYNC':
        return this.lastIfcamSync();
      case 'OVERDUE_TRAININGS':
        return this.overdueTrainings();
      default:
        return undefined;
    }
  }

  private async complianceByBu(): Promise<Answer> {
    const rows = await this.runner.rows(queries.businessUnitCompliance);
    const lines = rows.map((row) =>
      this.messages.buLine(
        text(row, 'bu'),
        this.messages.employeeRate(rateOrNull(row, 'employee_rate'), text(row, 'employee_compliant'), text(row, 'employee_total')),
        this.messages.obligationRate(rateOrNull(row, 'obligation_rate'), text(row, 'obligation_compliant'), text(row, 'obligation_total')),
      ),
    );
    const answer =
      rows.length === 0
        ? this.messages.noBu
        : [this.messages.buHeading(text(rows[0] ?? {}, 'reference_date')), ...lines].join('\n');
    return answered(answer, [evidenceOf(this.messages.labels.businessUnits, 'business_unit_compliance', rows)]);
  }

  private async businessUnitPeople(intent: Intent): Promise<Answer> {
    const units = await this.runner.rows(queries.businessUnitPeopleSummary);
    if (units.length === 0) return answered(this.messages.noBu, []);
    const match = closestTerm(intent.subject ?? '', units.map((row) => text(row, 'business_unit')));
    const unit = units.find((row) => text(row, 'business_unit') === match?.term);
    if (match === undefined || unit === undefined) {
      const options = units.map((row) => this.messages.unitOption(text(row, 'business_unit'), text(row, 'people')));
      return answered(this.messages.whichUnit(options), []);
    }
    const people = await this.runner.rows(queries.businessUnitPeople(match.term, intent.personState));
    return answered(this.unitPeopleAnswer(unit, people, match, intent.personState), [
      evidenceOf(this.messages.labels.unitPeople(match.term), 'business_unit_people', people),
    ]);
  }

  private unitPeopleAnswer(unit: Row, people: Row[], match: TermMatch, personState: PersonState | undefined): string {
    const name = text(unit, 'business_unit');
    const state = personState === undefined ? null : this.messages.status(personState);
    const heading = [
      ...(match.distance > 0 ? [this.messages.unitMatched(match.heard, name)] : []),
      this.messages.unitPeopleHeading({
        unit: name,
        referenceDate: text(unit, 'reference_date'),
        people: text(unit, 'people'),
        nonCompliant: text(unit, 'non_compliant'),
        atRisk: text(unit, 'at_risk'),
        compliant: text(unit, 'compliant'),
      }),
    ];
    if (people.length === 0) return [...heading, this.messages.noUnitPeople(name, state)].join('\n');
    const total = text(unit, personState === undefined ? 'people' : STATE_TOTALS[personState]);
    const lines = people.map((row) =>
      this.messages.unitPersonLine(
        text(row, 'display_name') || this.messages.unnamedPerson,
        text(row, 'job_title'),
        this.messages.status(text(row, 'state')),
        text(row, 'non_compliant'),
        text(row, 'at_risk'),
      ),
    );
    return [...heading, this.messages.unitPeopleShown(people.length, total, state), ...lines].join('\n');
  }

  private async overdueTrainings(): Promise<Answer> {
    if ((await calculationReferenceDate(this.runner)) === undefined) return answered(this.messages.noCalculation, []);
    const [totals] = await this.runner.rows(queries.overdueTrainingTotals);
    const rows = await this.runner.rows(queries.overdueTrainings);
    const lines = rows.map((row) =>
      this.messages.overdueCourseLine(text(row, 'course_title'), text(row, 'overdue_obligations'), text(row, 'people'), text(row, 'earliest_deadline')),
    );
    const answer =
      rows.length === 0
        ? this.messages.noOverdueTrainings
        : [
            this.messages.overdueTrainingsHeading(text(totals ?? {}, 'obligations'), text(totals ?? {}, 'people'), text(totals ?? {}, 'courses'), rows.length),
            ...lines,
          ].join('\n');
    return answered(answer, [evidenceOf(this.messages.labels.overdueTrainings, 'overdue_trainings', rows)]);
  }

  private async requestsAtTraining(): Promise<Answer> {
    const [totals] = await this.runner.rows(queries.trainingStage.totals);
    const total = Number(totals?.total ?? 0);
    const rows = await this.runner.rows(queries.trainingStage.list);
    const lines = rows.map((row) =>
      this.messages.requestLine(
        text(row, 'course_title'),
        text(row, 'person_name'),
        text(row, 'request_date'),
        row.paid === true ? `EUR ${euro(row.cost_eur)}` : this.messages.freeRequest,
      ),
    );
    const answer =
      total === 0
        ? this.messages.noRequestsAtTraining
        : [this.messages.requestsAtTraining(total, Number(totals?.paid ?? 0)), ...lines].join('\n');
    return answered(answer, [evidenceOf(this.messages.labels.requestsAtTraining, 'training_requests', rows)]);
  }

  private async requestsByBusinessUnit(): Promise<Answer> {
    const rows = await this.runner.rows(queries.requestsByBusinessUnit);
    const lines = rows.map((row) =>
      this.messages.requestsByBuLine(text(row, 'business_unit'), text(row, 'total'), text(row, 'paid')),
    );
    return answered(
      this.messages.list(this.messages.requestsByBuHeading, this.messages.noRequests, lines),
      [evidenceOf(this.messages.labels.requestsByBu, 'training_requests', rows)],
    );
  }

  private async lastIfcamSync(): Promise<Answer> {
    const [sync] = await this.runner.rows(queries.latestIfcamSync);
    if (sync === undefined) return answered(this.messages.ifcamUnavailable, []);
    const changes = await this.runner.rows(queries.ifcamChanges(text(sync, 'id')));
    const sample = changes.map((row) => this.messages.ifcamSampleLine(text(row, 'action'), text(row, 'field'), text(row, 'cause')));
    const lines = [
      this.messages.ifcamHeading(text(sync, 'reference_date'), text(sync, 'ran_at')),
      this.messages.ifcamCounts(text(sync, 'added'), text(sync, 'removed'), text(sync, 'modified_records'), text(sync, 'field_changes')),
      this.messages.ifcamIssues(text(sync, 'exceptions'), text(sync, 'quarantined')),
      ...(sample.length === 0 ? [] : [this.messages.ifcamSampleHeading, ...sample]),
    ];
    return answered(lines.join('\n'), [
      evidenceOf(this.messages.labels.ifcamSync, 'ifcam_syncs', [sync]),
      evidenceOf(this.messages.labels.ifcamChanges, 'ifcam_sync_changes', changes),
    ]);
  }
}
