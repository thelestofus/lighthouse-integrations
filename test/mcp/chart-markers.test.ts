import { describe, expect, it } from 'vitest';
import { placeCharts } from '../../src/mcp/charts/chart-markers.js';
import type { Chart } from '../../src/mcp/charts/chart-spec.js';

function chart(id: string): Chart {
  return { id, type: 'bar', title: `Chart ${id}`, unit: 'count', x: 'unit', y: ['total'], rows: [{ unit: 'Sales', total: 1 }], truncated: false };
}

const charts = [chart('c1'), chart('c2'), chart('c3')];

describe('placeCharts', () => {
  it('keeps an answer without markers and returns every chart', () => {
    expect(placeCharts('Two units lead.', charts)).toEqual({ answer: 'Two units lead.', charts });
  });

  it('puts each marker on its own line and returns only the placed charts in marker order', () => {
    const placed = placeCharts('Sales leads with **12**. [[chart:c2]] Ops follows.\n\n[[chart:c1]]', charts);

    expect(placed.answer).toBe('Sales leads with **12**.\n[[chart:c2]]\nOps follows.\n\n[[chart:c1]]');
    expect(placed.charts.map((item) => item.id)).toEqual(['c2', 'c1']);
  });

  it('drops markers of unknown charts and repeated markers', () => {
    const placed = placeCharts('First.\n[[chart:c1]]\nSecond.\n[[chart:c9]]\n[[chart:c1]]', charts);

    expect(placed.answer).toBe('First.\n[[chart:c1]]\nSecond.');
    expect(placed.charts.map((item) => item.id)).toEqual(['c1']);
  });

  it('returns every chart when no marker names a chart that was built', () => {
    const placed = placeCharts('Summary.\n[[chart:c7]]', charts);

    expect(placed).toEqual({ answer: 'Summary.', charts });
  });
});
