import { describe, expect, it } from 'vitest';
import { ProposalHandlers } from '../../src/ai/deterministic/proposal-handlers.js';
import { messagesFor } from '../../src/ai/deterministic/messages.js';
import type { Role } from '../../src/platform/auth/user-context.js';
import { TEST_SECTIONS } from '../support/prompt-sections.js';

const ROW = {
  id: '7',
  person_name: 'Report A',
  course_title: 'Safety | Basics',
  cost_eur: '120.5',
  stage: 'MANAGER',
  state: 'PENDING',
  version: 3,
  source_ref: 'learning:request:7',
};

function reader(rows: Record<string, unknown>[]) {
  const queries: string[] = [];
  return {
    queries,
    rows: async (sql: string) => {
      queries.push(sql);
      return rows;
    },
  };
}

function expectedSql(stage: string): string {
  return `select id, person_name, course_title, cost_eur, stage, state, version, source_ref from analytics.training_requests where stage = '${stage}' and state = 'PENDING' order by request_date, id limit 20`;
}

describe('ProposalHandlers request decisions', () => {
  it('does not execute a disabled skill when another skill is allowed for the role', async () => {
    const source = reader([ROW]);
    const handlers = new ProposalHandlers(source, '2030-05-20', messagesFor('en'), 'manager');
    const result = await handlers.handle({ name: 'DECIDE_REQUESTS' }, {
      enabled: true, model: 'default', prompt: '', skills: ['REMINDER'], tools: ['run_sql'], sections: TEST_SECTIONS,
    });
    expect(result).toBeUndefined();
    expect(source.queries).toEqual([]);
  });

  it.each<[Role, string]>([
    ['manager', 'MANAGER'],
    ['training', 'TRAINING'],
    ['finance', 'FINANCE'],
  ])('reads the %s stage from the role and proposes the decisions', async (role, stage) => {
    const source = reader([ROW]);

    const answer = await new ProposalHandlers(source, '2030-05-20', messagesFor('en'), role).handle({
      name: 'DECIDE_REQUESTS',
    });

    expect(source.queries).toEqual([expectedSql(stage)]);
    expect(answer?.proposal).toEqual({
      type: 'REQUEST_DECISIONS',
      stage,
      requests: [
        { requestId: '7', personName: 'Report A', courseTitle: 'Safety | Basics', costEur: 120.5, stage: 'MANAGER', version: 3 },
      ],
    });
    expect(answer?.evidence).toEqual([
      { label: `Requests waiting for ${stage}`, view: 'training_requests', rowIds: ['7'], sourceRefs: ['learning:request:7'] },
    ]);
  });

  it('answers with a sentence and a Markdown table', async () => {
    const answer = await new ProposalHandlers(reader([ROW]), '2030-05-20', messagesFor('pt'), 'manager').handle({
      name: 'MANAGER_PENDING_REQUESTS',
    });

    expect(answer?.answer).toBe(
      [
        '1 pedidos aguardam a sua decisão na etapa MANAGER. Use os botões abaixo para decidir.',
        '| Pedido | Pessoa | Curso | Custo |\n| --- | --- | --- | --- |\n| 7 | Report A | Safety \\| Basics | EUR 120.50 |',
      ].join('\n\n'),
    );
  });

  it('says nothing waits and proposes nothing when there are no rows', async () => {
    const answer = await new ProposalHandlers(reader([]), '2030-05-20', messagesFor('en'), 'finance').handle({
      name: 'DECIDE_REQUESTS',
    });

    expect(answer).toEqual({
      answer: 'Nothing is waiting for your decision at stage FINANCE.',
      evidence: [{ label: 'Requests waiting for FINANCE', view: 'training_requests', rowIds: [], sourceRefs: [] }],
      usage: null,
    });
  });

  it('does not query for a role without a decision stage', async () => {
    const source = reader([ROW]);

    const answer = await new ProposalHandlers(source, '2030-05-20', messagesFor('en'), 'employee').handle({
      name: 'DECIDE_REQUESTS',
    });

    expect(answer).toBeUndefined();
    expect(source.queries).toEqual([]);
  });
});
