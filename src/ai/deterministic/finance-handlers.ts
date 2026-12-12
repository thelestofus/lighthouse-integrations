import type { Answer } from '../investigation.types.js';
import { answered, euro } from './answer-format.js';
import type { Intent } from './intent-detector.js';
import type { Messages, Money } from './messages.js';
import { queries } from './queries.js';
import { evidenceOf, text, type RowReader } from './query-runner.js';

interface RequestQueries {
  readonly totals: string;
  readonly list: string;
}

export class FinanceHandlers {
  constructor(
    private readonly runner: RowReader,
    private readonly messages: Messages,
  ) {}

  async handle(intent: Intent): Promise<Answer | undefined> {
    switch (intent.name) {
      case 'PENDING_FINANCE_REQUESTS':
        return this.requests(queries.financePending, this.messages.pendingFinance, this.messages.labels.financePending);
      case 'FINANCE_APPROVED':
        return this.requests(queries.financeApproved, this.messages.approvedFinance, this.messages.labels.financeApproved);
      default:
        return undefined;
    }
  }

  private async requests(source: RequestQueries, heading: (money: Money) => string, label: string): Promise<Answer> {
    const [totals] = await this.runner.rows(source.totals);
    const rows = await this.runner.rows(source.list);
    const lines = rows.map((row) =>
      this.messages.requestedBy(text(row, 'course_title'), text(row, 'person_name'), `EUR ${euro(row.cost_eur)}`),
    );
    const summary = heading({ count: Number(totals?.total ?? 0), eur: euro(totals?.total_eur ?? 0) });
    return answered([summary, ...lines].join('\n'), [evidenceOf(label, 'training_requests', rows)]);
  }
}
