import { describe, expect, it } from 'vitest';
import { DeterministicAnswerer } from '../../src/ai/deterministic/deterministic-answerer.js';
import { EmployeeHandlers } from '../../src/ai/deterministic/employee-handlers.js';
import { messagesFor } from '../../src/ai/deterministic/messages.js';
import { TeamHandlers } from '../../src/ai/deterministic/team-handlers.js';
import { TrainingHandlers } from '../../src/ai/deterministic/training-handlers.js';
import type { DataFreshness } from '../../src/ai/data-freshness.js';
import type { AnswerContext } from '../../src/ai/investigation.types.js';
import type { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { PersonKpiTools } from '../../src/mcp/person-kpi-tools.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';

const NO_ROWS = { rows: async () => [] };

function answererWith(outcome: 'success' | 'failed' | 'rejected'): DeterministicAnswerer {
  const tools = { runSql: async () => ({ outcome, payload: { rows: [] }, count: 0 }) } as unknown as InvestigationTools;
  const freshness = { read: async () => '2030-06-01T08:00:00.000Z' } as unknown as DataFreshness;
  return new DeterministicAnswerer(tools, freshness, { now: () => new Date('2030-05-20T09:00:00Z') }, { available: () => false } as unknown as PersonKpiTools);
}

function contextFor(role: Role, question: string): AnswerContext {
  const user: UserContext = { subject: 's', username: 'u', email: 'person@example.test', role };
  const session = { user, allowsTool: () => true, policy: undefined };
  return { question, history: [], session, bearer: 'b', signal: new AbortController().signal, actionTools: [] } as unknown as AnswerContext;
}

describe('empty answers and unavailable data are different answers', () => {
  it.each<[Role, string, string]>([
    ['employee', 'What are my pending mandatory trainings?', 'I could not read the data'],
    ['employee', 'Which courses are recommended to me?', 'I could not read the data'],
    ['manager', 'What is my team compliance?', 'I could not read the data'],
    ['training', 'Which trainings are overdue?', 'I could not read the data'],
    ['training', 'What are the IFCAM changes and exceptions?', 'I could not read the data'],
    ['employee', 'Quais cursos me foram recomendados?', 'Não consegui ler os dados'],
  ])('says the source is unavailable when the view fails for %s: %s', async (role, question, expected) => {
    const answer = await answererWith('failed').answer(contextFor(role, question));

    expect(answer.answer).toContain(expected);
    expect(answer.answer).not.toContain('none');
    expect(answer.evidence).toEqual([]);
  });

  it('keeps the failure of an action intent as an error', async () => {
    await expect(answererWith('failed').answer(contextFor('manager', 'Remind who has a course due by Friday'))).rejects.toThrow('failed');
  });

  it.each(['en', 'pt'] as const)('says there is no calculation when no calculation run exists (%s)', async (language) => {
    const messages = messagesFor(language);
    const answers = [
      await new EmployeeHandlers(NO_ROWS, messages).handle({ name: 'MY_PENDING_TRAININGS' }),
      await new EmployeeHandlers(NO_ROWS, messages).handle({ name: 'MY_NEXT_DEADLINE' }),
      await new EmployeeHandlers(NO_ROWS, messages).handle({ name: 'MY_COMPLIANCE' }),
      await new TeamHandlers(NO_ROWS, messages).handle({ name: 'TEAM_AT_RISK' }),
      await new TeamHandlers(NO_ROWS, messages).handle({ name: 'TEAM_NON_COMPLIANT' }),
      await new TeamHandlers(NO_ROWS, messages).handle({ name: 'TEAM_COMPLIANCE' }),
      await new TrainingHandlers(NO_ROWS, messages).handle({ name: 'OVERDUE_TRAININGS' }),
    ];

    expect(answers.map((answer) => answer?.answer)).toEqual(Array(answers.length).fill(messages.noCalculation));
  });

  it('says none when the calculation exists and the lists are empty', async () => {
    const runner = { rows: async (sql: string) => (sql.includes('compliance_run') ? [{ id: 'run', reference_date: '2030-06-01' }] : []) };
    const messages = messagesFor('en');

    expect((await new TeamHandlers(runner, messages).handle({ name: 'TEAM_AT_RISK' }))?.answer).toBe(messages.noTeamAtRisk);
    expect((await new TeamHandlers(runner, messages).handle({ name: 'TEAM_NON_COMPLIANT' }))?.answer).toBe(messages.noTeamNonCompliant);
    expect((await new TrainingHandlers(runner, messages).handle({ name: 'OVERDUE_TRAININGS' }))?.answer).toBe(messages.noOverdueTrainings);
  });
});
