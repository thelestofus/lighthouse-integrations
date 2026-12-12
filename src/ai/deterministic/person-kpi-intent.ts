import type { Intent } from './intent-detector.js';
import type { PersonKpiMetric } from './person-kpi-messages.js';
import { Question } from './question.js';

const METRIC_PHRASES: Readonly<Record<PersonKpiMetric, readonly string[]>> = {
  avg: ['average training hours', 'average hours', 'avg hours', 'mean hours', 'horas medias', 'media de horas', 'media horas'],
  hours: ['total training hours', 'total hours', 'training hours', 'hours', 'horas totais', 'total de horas', 'horas'],
  part: ['individual participations', 'participations', 'participacoes individuais', 'participacoes'],
  dist: ['distinct courses', 'different courses', 'cursos distintos', 'cursos diferentes', 'courses', 'cursos'],
  status: ['training status counts', 'training status', 'status counts', 'contagem de status', 'status', 'estado'],
  comp: ['employee compliance rate', 'compliance rate', 'taxa de conformidade', 'taxa de compliance', 'compliance', 'conformidade'],
};
const PHRASES = (Object.entries(METRIC_PHRASES) as [PersonKpiMetric, readonly string[]][])
  .flatMap(([metric, phrases]) => phrases.map((phrase) => ({ metric, phrase })))
  .sort((first, second) => second.phrase.length - first.phrase.length);
const KPI_REQUEST = new RegExp(`\\bkpis?\\s+(?:(?:of|for|de|da|do)\\s+)?(${PHRASES.map(({ phrase }) => phrase).join('|')})\\s+(?:of|for|de|da|do|dos|das|para)\\s+(.+)$`);
const UNMATCHABLE = /[%_\\]/g;
const TRAILING_PUNCTUATION = /[\s?.!]+$/;

export function personKpiIntent(question: Question): Intent | undefined {
  const match = KPI_REQUEST.exec(question.text);
  const metric = PHRASES.find(({ phrase }) => phrase === match?.[1])?.metric;
  const personName = match?.[2]?.replace(UNMATCHABLE, ' ').replace(TRAILING_PUNCTUATION, '').trim();
  return metric === undefined || !personName ? undefined : { name: 'PERSON_KPI', metric, personName };
}
