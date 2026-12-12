import type { Answer } from '../investigation.types.js';
import { answered, euro } from './answer-format.js';
import type { Intent } from './intent-detector.js';
import type { Messages } from './messages.js';
import { queries } from './queries.js';
import { evidenceOf, text, type RowReader, type Row } from './query-runner.js';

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
      case 'REQUESTS_AT_TRAINING':
        return this.requestsAtTraining();
      case 'REQUESTS_BY_BU':
        return this.requestsByBusinessUnit();
      case 'IFCAM_LAST_SYNC':
        return this.lastIfcamSync();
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
