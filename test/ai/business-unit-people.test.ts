import { describe, expect, it } from 'vitest';
import { detectIntent } from '../../src/ai/deterministic/intent-detector.js';
import { messagesFor } from '../../src/ai/deterministic/messages.js';
import type { Row, RowReader } from '../../src/ai/deterministic/query-runner.js';
import { TrainingHandlers } from '../../src/ai/deterministic/training-handlers.js';

const TODAY = new Date('2030-05-20T09:00:00Z');

const UNITS: Row[] = [
  { business_unit: 'AZQORE', people: '375', non_compliant: '120', at_risk: '2', compliant: '250', reference_date: '2026-12-10' },
  { business_unit: 'LCL', people: '75', non_compliant: '30', at_risk: '2', compliant: '43', reference_date: '2026-12-10' },
];

const AZQORE_AT_RISK: Row[] = [
  { id: 'p-1', display_name: 'Diana Ferreira', job_title: 'Analyst', state: 'AT_RISK', non_compliant: '0', at_risk: '1', source_ref: 'compliance:person:p-1' },
  { id: 'p-2', display_name: null, job_title: null, state: 'AT_RISK', non_compliant: '0', at_risk: '2', source_ref: 'compliance:person:p-2' },
];

class FakeRows implements RowReader {
  readonly statements: string[] = [];

  constructor(private readonly people: Row[]) {}

  async rows(sql: string): Promise<Row[]> {
    this.statements.push(sql);
    return sql.includes('group by business_unit') ? UNITS : this.people;
  }
}

describe('people of a business unit', () => {
  it.each([
    ['Quem da BU LCL está não conforme?', 'NON_COMPLIANT'],
    ['Who in AZQIRP is at risk?', 'AT_RISK'],
    ['Pessoas da unidade de negócio CAPF&M que estão conformes', 'COMPLIANT'],
    ['Which employees of the business unit LCL are overdue?', 'NON_COMPLIANT'],
  ])('reads %s as a question about the people of one business unit', (question, personState) => {
    expect(detectIntent('training', question, TODAY)).toEqual({ name: 'BU_PEOPLE', subject: question, personState });
  });

  it('lists everyone of the unit when the question names no state', () => {
    expect(detectIntent('training', 'Who is in AZQORE?', TODAY)).toEqual({ name: 'BU_PEOPLE', subject: 'Who is in AZQORE?' });
  });

  it.each([
    ['What is the compliance rate by BU?', 'COMPLIANCE_BY_BU'],
    ['Quantas pessoas conformes por BU?', 'COMPLIANCE_BY_BU'],
    ['Which business units send the most requests?', 'REQUESTS_BY_BU'],
    ['Who has overdue trainings?', 'OVERDUE_TRAININGS'],
    ['What changed in the last IFCAM sync?', 'IFCAM_LAST_SYNC'],
  ])('keeps %s on its own intent', (question, name) => {
    expect(detectIntent('training', question, TODAY)?.name).toBe(name);
  });

  it('gives the intent to Training only', () => {
    expect(detectIntent('employee', 'Who in AZQORE is at risk?', TODAY)?.name).not.toBe('BU_PEOPLE');
    expect(detectIntent('finance', 'Who in AZQORE is at risk?', TODAY)?.name).not.toBe('BU_PEOPLE');
  });

  it('matches a misheard name to the closest unit, says so and lists its people in the state asked', async () => {
    const reader = new FakeRows(AZQORE_AT_RISK);
    const answer = await new TrainingHandlers(reader, messagesFor('en')).handle({
      name: 'BU_PEOPLE',
      subject: 'Who in AZQIRP is at risk?',
      personState: 'AT_RISK',
    });

    expect(answer).toEqual({
      answer: [
        'I read "AZQIRP" as AZQORE, the closest business unit name.',
        'AZQORE, calculation run with reference date 2026-12-10: 375 active people (120 Non-Compliant, 2 At Risk, 250 Compliant).',
        'Showing 2 of 2 people in state At Risk:',
        'Diana Ferreira (Analyst): At Risk; 0 overdue, 1 At Risk',
        'Person without a name in HR: At Risk; 0 overdue, 2 At Risk',
      ].join('\n'),
      evidence: [
        { label: 'People of AZQORE', view: 'business_unit_people', rowIds: ['p-1', 'p-2'], sourceRefs: ['compliance:person:p-1', 'compliance:person:p-2'] },
      ],
      usage: null,
    });
    expect(reader.statements).toHaveLength(2);
    expect(reader.statements[1]).toContain("where business_unit = 'AZQORE' and state = 'AT_RISK'");
  });

  it('answers in Portuguese without the note when the name is exact', async () => {
    const reader = new FakeRows([]);
    const answer = await new TrainingHandlers(reader, messagesFor('pt')).handle({ name: 'BU_PEOPLE', subject: 'Quem da LCL está Em risco?', personState: 'AT_RISK' });

    expect(answer?.answer).toBe(
      [
        'LCL, execução de referência com data 2026-12-10: 75 pessoas ativas (30 Não conformes, 2 Em risco, 43 Conformes).',
        'Não há pessoas com estado Em risco em LCL.',
      ].join('\n'),
    );
    expect(reader.statements[1]).toContain("where business_unit = 'LCL' and state = 'AT_RISK'");
  });

  it('asks which unit when the question names none or two equally close', async () => {
    for (const subject of ['Who is in the business unit?', 'Quem da LCL e da AZQORE?']) {
      const reader = new FakeRows([]);
      const answer = await new TrainingHandlers(reader, messagesFor('en')).handle({ name: 'BU_PEOPLE', subject });

      expect(answer).toEqual({
        answer: 'Which business unit? The business units with active people are: AZQORE (375 people), LCL (75 people).',
        evidence: [],
        usage: null,
      });
      expect(reader.statements).toHaveLength(1);
    }
  });

  it('says there is no compliance data when no unit has active people', async () => {
    const answer = await new TrainingHandlers({ rows: async () => [] }, messagesFor('en')).handle({ name: 'BU_PEOPLE', subject: 'Who is in LCL?' });

    expect(answer?.answer).toBe('No compliance data is available.');
  });
});
