import { z } from 'zod';

export const CHART_TOOL = 'build_chart';

export const CHART_TYPES = [
  'bar',
  'column',
  'stacked_bar',
  'stacked_column',
  'line',
  'area',
  'heatmap',
  'scatter',
  'funnel',
  'treemap',
  'sankey',
  'segmented',
  'kpi',
] as const;

export const CHART_UNITS = ['count', 'hours', 'percent', 'currency', 'none'] as const;

export const CHART_FIELDS = ['category', 'series', 'value', 'x', 'y', 'source', 'target', 'label'] as const;

export const MAX_CHARTS = 6;
export const MAX_TITLE_LENGTH = 120;
export const MAX_NOTE_LENGTH = 200;
export const MAX_LABEL_LENGTH = 80;

export type ChartType = (typeof CHART_TYPES)[number];
export type ChartUnit = (typeof CHART_UNITS)[number];
export type ChartField = (typeof CHART_FIELDS)[number];
export type ChartCell = string | number | null;
export type ChartFields = Partial<Record<ChartField, string>>;

export interface ChartRule {
  readonly required: readonly ChartField[];
  readonly optional: readonly ChartField[];
  readonly numeric: readonly ChartField[];
  readonly maxRows: number;
  readonly limits: Partial<Record<ChartField, number>>;
}

const RANKED: ChartRule = {
  required: ['category', 'value'],
  optional: ['series'],
  numeric: ['value'],
  maxRows: 320,
  limits: { category: 40, series: 8 },
};

const TREND: ChartRule = {
  required: ['category', 'value'],
  optional: ['series'],
  numeric: ['value'],
  maxRows: 480,
  limits: { category: 120, series: 8 },
};

const PARTS = (parts: number): ChartRule => ({
  required: ['category', 'value'],
  optional: [],
  numeric: ['value'],
  maxRows: parts,
  limits: { category: parts },
});

export const CHART_RULES: Readonly<Record<ChartType, ChartRule>> = {
  bar: RANKED,
  column: RANKED,
  stacked_bar: { ...RANKED, required: ['category', 'series', 'value'], optional: [] },
  stacked_column: { ...TREND, required: ['category', 'series', 'value'], optional: [] },
  line: TREND,
  area: TREND,
  heatmap: { required: ['x', 'y', 'value'], optional: [], numeric: ['value'], maxRows: 500, limits: { x: 60, y: 40 } },
  scatter: { required: ['x', 'y'], optional: ['label', 'series'], numeric: ['x', 'y'], maxRows: 500, limits: { series: 3 } },
  funnel: PARTS(8),
  treemap: { required: ['category', 'value'], optional: ['series'], numeric: ['value'], maxRows: 100, limits: { series: 8 } },
  sankey: { required: ['source', 'target', 'value'], optional: [], numeric: ['value'], maxRows: 80, limits: {} },
  segmented: PARTS(6),
  kpi: PARTS(6),
};

const column = z.string().min(1).max(63);

export const chartRequestSchema = {
  sql: z.string().min(1).max(8000),
  type: z.enum(CHART_TYPES),
  title: z.string().min(1).max(MAX_TITLE_LENGTH),
  note: z.string().max(MAX_NOTE_LENGTH).optional(),
  unit: z.enum(CHART_UNITS),
  fields: z.object({
    category: column.optional(),
    series: column.optional(),
    value: column.optional(),
    x: column.optional(),
    y: column.optional(),
    source: column.optional(),
    target: column.optional(),
    label: column.optional(),
  }),
};

export interface ChartRequest {
  readonly sql: string;
  readonly type: ChartType;
  readonly title: string;
  readonly note?: string;
  readonly unit: ChartUnit;
  readonly fields: ChartFields;
}

export interface ChartAxes {
  readonly x: string;
  readonly y: readonly string[];
  readonly series?: string;
}

export interface ChartData extends ChartAxes {
  readonly type: ChartType;
  readonly title: string;
  readonly note?: string;
  readonly unit: ChartUnit;
  readonly rows: readonly Readonly<Record<string, ChartCell>>[];
  readonly truncated: boolean;
}

export interface Chart extends ChartData {
  readonly id: string;
}

export const CHART_TOOL_DESCRIPTION = [
  'Run one read-only SELECT over the analytics views and turn its rows into a chart shown in the answer.',
  'Aggregate in SQL and order the rows as they should appear. The fields name the columns of the result:',
  'bar, column, line, area, funnel, treemap, segmented and kpi need category and value (series is optional for bar, column, line, area and treemap);',
  'stacked_bar (horizontal) and stacked_column (vertical, for parts of each month or period) need category, series and value; heatmap needs x, y and value; scatter needs numeric x and y (label and series optional); sankey needs source, target and value.',
  'Limits: bar, column and stacked_bar 40 categories; line, area and stacked_column 120; funnel 8 stages; segmented and kpi 6 parts; series 8 (scatter 3).',
  'Returns the chart marker to write alone on its own line in the answer.',
].join(' ');
