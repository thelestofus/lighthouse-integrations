import { markdownTable } from '../ai/deterministic/answer-format.js';

const HEADERS = {
  en: ['Request', 'Person', 'Business unit', 'Course', 'Cost', 'Requested'],
  pt: ['Pedido', 'Pessoa', 'Unidade', 'Curso', 'Custo', 'Data do pedido'],
  es: ['Solicitud', 'Persona', 'Unidad', 'Curso', 'Coste', 'Fecha de solicitud'],
  fr: ['Demande', 'Personne', 'Unité', 'Formation', 'Coût', 'Date de demande'],
};

const MARKER = /\[\[requests:([a-z0-9_-]+):([a-z-]+)\]\]/gi;

function cell(value: unknown): string {
  return String(value ?? '—').replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
}

export class RequestTables {
  private readonly rows = new Map<string, string[][]>();

  register(requests: readonly Record<string, unknown>[]): string[] {
    const id = `t${this.rows.size + 1}`;
    this.rows.set(id, requests.map((row) => [
      cell(row.id), cell(row.person_name), cell(row.business_unit), cell(row.course_title),
      row.cost_eur == null ? '—' : `${cell(row.cost_eur)} EUR`, cell(row.request_date),
    ]));
    return Object.keys(HEADERS).map((language) => `[[requests:${id}:${language}]]`);
  }

  render(answer: string): string {
    if (!answer.includes('[[requests:')) return answer;
    let placed = false;
    return answer.replace(MARKER, (_, id: string, language: string) => {
      const rows = this.rows.get(id);
      if (placed || !rows || !Object.hasOwn(HEADERS, language)) return '';
      placed = true;
      return `\n\n${markdownTable(HEADERS[language as keyof typeof HEADERS], rows)}\n\n`;
    }).replace(/\n{3,}/g, '\n\n').trim();
  }
}
