import { describe, expect, it } from 'vitest';
import { chartFrom } from '../../src/mcp/charts/chart-builder.js';
import type { ChartRequest } from '../../src/mcp/charts/chart-spec.js';

function request(changes: Partial<ChartRequest> = {}): ChartRequest {
  return { sql: 'select 1', type: 'bar', title: ' Requests by unit ', unit: 'count', fields: { category: 'unit', value: 'total' }, ...changes };
}

function problemOf(build: ReturnType<typeof chartFrom>): string | undefined {
  return 'problem' in build ? build.problem : undefined;
}

describe('chartFrom', () => {
  it('turns database values into labels and numbers and keeps only the fields of the type', () => {
    const build = chartFrom(
      request({ fields: { category: 'unit', value: 'total', x: 'ignored' }, note: '  Last 12 months  ' }),
      [
        { unit: 'Sales', total: '12', other: 'dropped' },
        { unit: new Date(2026, 0, 5), total: 3.5, other: 'dropped' },
        { unit: null, total: null, other: 'dropped' },
      ],
      true,
    );

    expect(build).toEqual({
      chart: {
        type: 'bar',
        title: 'Requests by unit',
        note: 'Last 12 months',
        unit: 'count',
        x: 'unit',
        y: ['total'],
        rows: [
          { unit: 'Sales', total: 12 },
          { unit: '2026-01-05', total: 3.5 },
          { unit: null, total: null },
        ],
        truncated: true,
      },
    });
  });

  it('shortens long labels to 80 characters', () => {
    const build = chartFrom(request(), [{ unit: 'a'.repeat(100), total: 1 }], false);

    expect('chart' in build && build.chart.rows[0]?.unit).toBe(`${'a'.repeat(79)}…`);
  });

  it.each([
    ['no rows', request(), [], 'The query returned no rows, so there is nothing to chart'],
    ['a missing field', request({ type: 'stacked_bar' }), [{ unit: 'Sales', total: 1 }], 'stacked_bar needs the fields series'],
    ['a missing series for stacked columns', request({ type: 'stacked_column' }), [{ unit: 'Sales', total: 1 }], 'stacked_column needs the fields series'],
    ['an unknown column', request({ fields: { category: 'bu', value: 'total' } }), [{ unit: 'Sales', total: 1 }], 'The result has no column for category=bu; its columns are unit, total'],
    ['one column for two fields', request({ fields: { category: 'total', value: 'total' } }), [{ total: 1 }], 'Each field needs its own column'],
    ['a value that is not a number', request(), [{ unit: 'Sales', total: '12' }, { unit: 'Ops', total: 'many' }], 'Column total has a value that is not a number in row 2'],
    ['an empty text value', request(), [{ unit: 'Sales', total: ' ' }], 'Column total has a value that is not a number in row 1'],
    ['too many parts', request({ type: 'segmented' }), Array.from({ length: 7 }, (_, index) => ({ unit: `U${index}`, total: index })), 'segmented takes at most 6 rows; aggregate further or add a LIMIT'],
    ['too many categories', request({ type: 'column' }), Array.from({ length: 41 }, (_, index) => ({ unit: `U${index}`, total: index })), 'column takes at most 40 distinct category values; this result has 41'],
    [
      'too many series',
      request({ type: 'scatter', fields: { x: 'cost', y: 'hours', series: 'unit' } }),
      ['A', 'B', 'C', 'D'].map((unit) => ({ unit, cost: 1, hours: 2 })),
      'scatter takes at most 3 distinct series values; this result has 4',
    ],
    [
      'a sankey loop',
      request({ type: 'sankey', fields: { source: 'from', target: 'to', value: 'total' } }),
      [{ from: 'MANAGER', to: 'TRAINING', total: 3 }, { from: 'TRAINING', to: 'MANAGER', total: 1 }],
      'sankey links must not form a loop; a node cannot lead back to itself',
    ],
  ] as const)('refuses %s with a reason the model can act on', (_, chart, rows, problem) => {
    expect(problemOf(chartFrom(chart, rows, false))).toBe(problem);
  });

  it.each([
    ['column', { category: 'month', value: 'total', series: 'state' }, { x: 'month', y: ['total'], series: 'state' }],
    ['stacked_column', { category: 'month', value: 'total', series: 'state' }, { x: 'month', y: ['total'], series: 'state' }],
    ['heatmap', { x: 'month', y: 'unit', value: 'total' }, { x: 'month', y: ['total'], series: 'unit' }],
    ['scatter', { x: 'cost', y: 'hours', label: 'course' }, { x: 'cost', y: ['hours'] }],
    ['sankey', { source: 'from', target: 'to', value: 'total' }, { x: 'from', y: ['total'], series: 'to' }],
    ['treemap', { category: 'course', value: 'total', series: 'provider' }, { x: 'course', y: ['total'], series: 'provider' }],
  ] as const)('maps the %s fields to the x, y and series of the answer', (type, fields, axes) => {
    const row = Object.fromEntries(Object.values(fields).map((column, index) => [column, ['cost', 'hours', 'total'].includes(column) ? index + 1 : `L${index}`]));

    const build = chartFrom(request({ type, fields }), [row], false);

    expect('chart' in build && { x: build.chart.x, y: build.chart.y, series: build.chart.series }).toEqual({ series: undefined, ...axes });
  });

  it('accepts a sankey whose links flow one way', () => {
    const build = chartFrom(
      request({ type: 'sankey', fields: { source: 'from', target: 'to', value: 'total' } }),
      [{ from: 'MANAGER', to: 'TRAINING', total: 3 }, { from: 'TRAINING', to: 'APPROVED', total: 2 }, { from: 'MANAGER', to: 'REJECTED', total: 1 }],
      false,
    );

    expect(problemOf(build)).toBeUndefined();
  });
});
