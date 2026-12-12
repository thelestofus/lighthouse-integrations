import type { Chart } from './chart-spec.js';

const MARKER_SPLIT = /(\[\[chart:[A-Za-z0-9_-]{1,16}\]\])/;
const MARKER_LINE = /^\[\[chart:([A-Za-z0-9_-]{1,16})\]\]$/;

export interface ChartedAnswer {
  readonly answer: string;
  readonly charts: readonly Chart[];
}

export function chartMarker(id: string): string {
  return `[[chart:${id}]]`;
}

function markerLines(line: string): string[] {
  if (!line.includes('[[chart:') || MARKER_LINE.test(line)) return [line];
  return line.split(MARKER_SPLIT).map((part) => part.trim()).filter((part) => part.length > 0);
}

export function placeCharts(answer: string, charts: readonly Chart[]): ChartedAnswer {
  if (!answer.includes('[[chart:')) return { answer, charts };
  const known = new Map(charts.map((chart) => [chart.id, chart]));
  const placed: Chart[] = [];
  const lines = answer
    .split('\n')
    .flatMap(markerLines)
    .filter((line) => {
      const id = MARKER_LINE.exec(line)?.[1];
      if (id === undefined) return true;
      const chart = known.get(id);
      if (chart === undefined || placed.includes(chart)) return false;
      placed.push(chart);
      return true;
    });
  return {
    answer: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    charts: placed.length > 0 ? placed : charts,
  };
}
