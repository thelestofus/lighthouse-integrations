import type { Chart } from '../mcp/charts/chart-spec.js';
import type { InvestigationSession } from '../mcp/investigation-session.js';

export function answerDraft(session: InvestigationSession, emit: (text: string, charts?: readonly Chart[]) => void) {
  let pending = '';
  let tablePlaced = false;
  const charts: Chart[] = [];

  function marker(value: string): string {
    if (value.startsWith('[[requests:')) {
      if (tablePlaced) return '';
      const table = session.requestTables.render(value);
      if (!table || table === value) return '';
      tablePlaced = true;
      return '\n\n' + table + '\n\n';
    }
    const chart = session.charts.find((item) => value === '[[chart:' + item.id + ']]');
    if (!chart || charts.includes(chart)) return '';
    charts.push(chart);
    return value;
  }

  return (delta: string) => {
    const count = charts.length;
    const text = pending + delta;
    const incomplete = /\[\[[^\]\n]{0,64}\]?$|\[$/.exec(text);
    pending = incomplete?.[0] ?? '';
    const ready = text.slice(0, text.length - pending.length).replace(/\[\[(?:requests|chart):[^\]\n]+\]\]/g, marker);
    if (ready) emit(ready, charts.length > count ? [...charts] : undefined);
  };
}
