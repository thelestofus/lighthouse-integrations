import type { PersonKpiCard } from '../../mcp/person-kpi-tools.js';
import type { ToolResult } from '../../mcp/investigation-tools.js';
import type { Answer } from '../investigation.types.js';
import { answered } from './answer-format.js';
import type { Intent } from './intent-detector.js';
import type { Messages } from './messages.js';
import type { PersonKpiMessages, PersonKpiMetric } from './person-kpi-messages.js';
import { queries } from './queries.js';
import { Question } from './question.js';
import { evidenceOf, text, type Row, type RowReader } from './query-runner.js';

const MISSING_HOURS_ROW = 'Records with missing hours';
const UNITS: Readonly<Partial<Record<PersonKpiMetric, string>>> = { hours: ' h', avg: ' h', comp: '%' };

export interface PersonKpiSource {
  read(personId: string): Promise<ToolResult>;
}

interface Scope {
  readonly headline: Record<string, unknown>;
  readonly status: Record<string, unknown>;
  readonly kpis: readonly PersonKpiCard[];
}

function matchOf(people: Row[], name: string): Row | undefined {
  const exact = people.filter((row) => new Question(text(row, 'display_name')).text === name);
  return exact.length === 1 ? exact[0] : people.length === 1 ? people[0] : undefined;
}

export class PersonKpiHandlers {
  constructor(
    private readonly runner: RowReader,
    private readonly messages: Messages,
    private readonly source: PersonKpiSource | undefined,
  ) {}

  async handle(intent: Intent): Promise<Answer | undefined> {
    if (intent.name !== 'PERSON_KPI' || intent.metric === undefined || intent.personName === undefined || this.source === undefined) return undefined;
    const words = this.messages.personKpis;
    const people = await this.runner.rows(queries.peopleByName(intent.personName));
    if (people.length === 0) return answered(words.noPerson(intent.personName), []);
    const person = matchOf(people, intent.personName);
    if (person === undefined) {
      return answered(words.ambiguousPerson(intent.personName, people.map((row) => text(row, 'display_name'))), []);
    }
    return this.answerFor(person, intent.metric, await this.source.read(text(person, 'person_id')));
  }

  private answerFor(person: Row, metric: PersonKpiMetric, result: ToolResult): Answer {
    const words = this.messages.personKpis;
    const name = text(person, 'display_name');
    const evidence = [evidenceOf(words.sourceLabel, 'people', [person])];
    if (result.outcome !== 'success') return answered(words.noKpis(name), evidence);
    const scope = result.payload as unknown as Scope;
    return answered([words.line(words.label[metric], name, this.value(metric, scope)), ...this.details(metric, scope)].join('\n'), evidence);
  }

  private value(metric: PersonKpiMetric, scope: Scope): string {
    const words = this.messages.personKpis;
    if (metric === 'status') return statusCounts(words, scope);
    const value = scope.kpis.find((card) => card.key === metric)?.value;
    return value === null || value === undefined ? words.notAvailable : `${value}${UNITS[metric] ?? ''}`;
  }

  private details(metric: PersonKpiMetric, scope: Scope): string[] {
    const words = this.messages.personKpis;
    if (metric === 'comp') return [words.complianceCounts(String(scope.headline.compliant), String(scope.headline.atRisk), String(scope.headline.nonCompliant))];
    if (metric !== 'hours') return [];
    const missing = scope.kpis.find((card) => card.key === 'hours')?.rows.find((row) => row.label === MISSING_HOURS_ROW)?.value ?? 0;
    return missing > 0 ? [words.missingHours(String(missing))] : [];
  }
}

function statusCounts(words: PersonKpiMessages, scope: Scope): string {
  const { completed, inProgress, notStarted, missingHours } = scope.status;
  return words.statusCounts(String(completed), String(inProgress), String(notStarted), String(missingHours));
}
