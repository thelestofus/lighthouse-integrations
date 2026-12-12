import type { Answer } from '../investigation.types.js';

export function answered(answer: string, evidence: Answer['evidence']): Answer {
  return { answer, evidence, usage: null };
}

export function euro(value: unknown): string {
  return Number(value).toFixed(2);
}

function tableCell(value: string): string {
  return value.replaceAll('|', '\\|');
}

export function markdownTable(header: readonly string[], rows: string[][]): string {
  const line = (cells: readonly string[]) => `| ${cells.map(tableCell).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}
