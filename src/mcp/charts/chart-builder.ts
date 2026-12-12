import {
  CHART_RULES,
  MAX_LABEL_LENGTH,
  type ChartAxes,
  type ChartCell,
  type ChartData,
  type ChartField,
  type ChartFields,
  type ChartRequest,
} from './chart-spec.js';

export type ChartBuild = { readonly chart: ChartData } | { readonly problem: string };

type SourceRow = Record<string, unknown>;
type ChartRow = Record<string, ChartCell>;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function dateLabel(value: Date): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function labelOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return dateLabel(value);
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length <= MAX_LABEL_LENGTH ? text : `${text.slice(0, MAX_LABEL_LENGTH - 1)}…`;
}

function numberOf(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  const number = typeof value === 'number' ? value : typeof value === 'string' || typeof value === 'bigint' ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : undefined;
}

function usedFields(request: ChartRequest): ChartFields {
  const rule = CHART_RULES[request.type];
  return Object.fromEntries(
    [...rule.required, ...rule.optional].flatMap((field) => {
      const column = request.fields[field];
      return column === undefined ? [] : [[field, column]];
    }),
  );
}

function fieldProblem(request: ChartRequest, fields: ChartFields, columns: readonly string[]): string | undefined {
  const absent = CHART_RULES[request.type].required.filter((field) => fields[field] === undefined);
  if (absent.length > 0) return `${request.type} needs the fields ${absent.join(', ')}`;
  const names = Object.values(fields);
  if (new Set(names).size !== names.length) return 'Each field needs its own column';
  const unknown = Object.entries(fields).filter(([, name]) => !columns.includes(name));
  if (unknown.length === 0) return undefined;
  return `The result has no column for ${unknown.map(([field, name]) => `${field}=${name}`).join(', ')}; its columns are ${columns.join(', ')}`;
}

function projected(rows: readonly SourceRow[], fields: ChartFields, numeric: readonly ChartField[]): ChartRow[] | string {
  const entries = Object.entries(fields) as [ChartField, string][];
  const result: ChartRow[] = [];
  for (const [index, row] of rows.entries()) {
    const cells: ChartRow = {};
    for (const [field, name] of entries) {
      const cell = numeric.includes(field) ? numberOf(row[name]) : labelOf(row[name]);
      if (cell === undefined) return `Column ${name} has a value that is not a number in row ${index + 1}`;
      cells[name] = cell;
    }
    result.push(cells);
  }
  return result;
}

function limitProblem(request: ChartRequest, fields: ChartFields, rows: readonly ChartRow[]): string | undefined {
  const rule = CHART_RULES[request.type];
  if (rows.length > rule.maxRows) return `${request.type} takes at most ${rule.maxRows} rows; aggregate further or add a LIMIT`;
  for (const [field, max] of Object.entries(rule.limits) as [ChartField, number][]) {
    const name = fields[field];
    if (name === undefined) continue;
    const distinct = new Set(rows.map((row) => row[name])).size;
    if (distinct > max) return `${request.type} takes at most ${max} distinct ${field} values; this result has ${distinct}`;
  }
  return undefined;
}

function hasCycle(rows: readonly ChartRow[], source: string, target: string): boolean {
  const next = new Map<ChartCell, ChartCell[]>();
  for (const row of rows) next.set(row[source] ?? null, [...(next.get(row[source] ?? null) ?? []), row[target] ?? null]);
  const done = new Set<ChartCell>();
  const visiting = new Set<ChartCell>();
  const visit = (node: ChartCell): boolean => {
    if (visiting.has(node)) return true;
    if (done.has(node)) return false;
    visiting.add(node);
    const cyclic = (next.get(node) ?? []).some(visit);
    visiting.delete(node);
    done.add(node);
    return cyclic;
  };
  return [...next.keys()].some(visit);
}

function shapeProblem(request: ChartRequest, fields: ChartFields, rows: readonly ChartRow[]): string | undefined {
  if (request.type !== 'sankey' || fields.source === undefined || fields.target === undefined) return undefined;
  return hasCycle(rows, fields.source, fields.target) ? 'sankey links must not form a loop; a node cannot lead back to itself' : undefined;
}

function axesOf(request: ChartRequest, fields: ChartFields): ChartAxes {
  const column = (field: ChartField): string => fields[field] ?? '';
  const series = (field: ChartField): Pick<ChartAxes, 'series'> => (fields[field] === undefined ? {} : { series: column(field) });
  switch (request.type) {
    case 'heatmap':
      return { x: column('x'), y: [column('value')], ...series('y') };
    case 'scatter':
      return { x: column('x'), y: [column('y')], ...series('series') };
    case 'sankey':
      return { x: column('source'), y: [column('value')], ...series('target') };
    default:
      return { x: column('category'), y: [column('value')], ...series('series') };
  }
}

export function chartFrom(request: ChartRequest, rows: readonly SourceRow[], truncated: boolean): ChartBuild {
  if (rows.length === 0) return { problem: 'The query returned no rows, so there is nothing to chart' };
  const fields = usedFields(request);
  const problem = fieldProblem(request, fields, Object.keys(rows[0] ?? {}));
  if (problem !== undefined) return { problem };
  const cells = projected(rows, fields, CHART_RULES[request.type].numeric);
  if (typeof cells === 'string') return { problem: cells };
  const invalid = limitProblem(request, fields, cells) ?? shapeProblem(request, fields, cells);
  if (invalid !== undefined) return { problem: invalid };
  return {
    chart: {
      type: request.type,
      title: request.title.trim(),
      ...(request.note?.trim() ? { note: request.note.trim() } : {}),
      unit: request.unit,
      ...axesOf(request, fields),
      rows: cells,
      truncated,
    },
  };
}
