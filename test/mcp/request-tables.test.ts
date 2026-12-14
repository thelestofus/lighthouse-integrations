import { describe, expect, it } from 'vitest';
import { RequestTables } from '../../src/mcp/request-tables.js';

const request = {
  id: 'R101', person_name: 'Report A', business_unit: 'ops', course_title: 'Course | A\nNew line',
  cost_eur: '80.50', request_date: '2030-05-01', source_ref: 'private-ref',
};

describe('tables from request queries', () => {
  it.each(['en', 'pt', 'es', 'fr'])('renders only the selected rows once in %s and keeps values inside their cells', (language) => {
    const tables = new RequestTables();
    tables.register([{ ...request, id: 'R100' }]);
    const markers = tables.register([request, { ...request, id: 'R102', cost_eur: 0, person_name: null }]);
    const marker = `[[requests:t2:${language}]]`;
    expect(markers).toContain(marker);
    const answer = tables.render(`Summary\n${marker}\n${marker}\nDone`);
    const lines = answer.split('\n').filter((line) => line.startsWith('|'));
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain(({ en: 'Request', pt: 'Pedido', es: 'Solicitud', fr: 'Demande' })[language]);
    expect(lines[2]).toBe('| R101 | Report A | ops | Course \\| A New line | 80.50 EUR | 2030-05-01 |');
    expect(lines[3]).toContain('| R102 | — |');
    expect(lines[3]).toContain('0 EUR');
    expect(answer).not.toMatch(/R100|private-ref|\[\[requests/);
  });

  it('keeps handwritten subsets intact and discards unknown and out-of-session markers', () => {
    const tables = new RequestTables();
    tables.register([request]);
    const subset = 'A filtered result\n\n| Id |\n| --- |\n| R102 |';
    expect(tables.render(subset)).toBe(subset);
    expect(tables.render('OK [[requests:t2:pt]] [[requests:t1:constructor]]')).toBe('OK');
    expect(new RequestTables().render('OK [[requests:t1:pt]]')).toBe('OK');
  });
});
