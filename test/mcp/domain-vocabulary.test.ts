import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainVocabulary, NO_TERMS } from '../../src/mcp/domain-vocabulary.js';
import { McpDatabase } from '../../src/mcp/mcp-database.js';
import { ScopedQueryExecutor, type QueryResult } from '../../src/mcp/scoped-query-executor.js';
import { SqlGuard } from '../../src/mcp/sql-guard.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import { FixtureDatabase } from '../support/fixture-database.js';
import { FakeClock } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';

function person(email: string, role: Role, scenarioId?: string): UserContext {
  return { subject: `subject-${email}`, username: email, email, role, ...(scenarioId === undefined ? {} : { scenarioId }) };
}

const training = person('training.one@example.test', 'training');
const employee = person('report.a@example.test', 'employee');

class CountingExecutor {
  readonly users: UserContext[] = [];
  failing = false;

  async run(user: UserContext): Promise<QueryResult> {
    this.users.push(user);
    if (this.failing) throw new Error('database unavailable');
    return { rows: [{ kind: 'unit', term: 'LCL' }, { kind: 'provider', term: 'IFCAM' }, { kind: 'unit', term: 'AZQORE' }], truncated: false };
  }
}

function vocabularyWith(executor: CountingExecutor, clock: FakeClock, capture: LogCapture): DomainVocabulary {
  return new DomainVocabulary(new SqlGuard(), executor as unknown as ScopedQueryExecutor, clock, capture.logger);
}

describe('domain vocabulary', () => {
  describe('on the analytics views', () => {
    let fixture: FixtureDatabase;
    let database: McpDatabase;
    let vocabulary: DomainVocabulary;

    beforeAll(async () => {
      fixture = await FixtureDatabase.startWithViews();
      const capture = new LogCapture();
      database = fixture.mcpDatabase(capture.logger);
      vocabulary = new DomainVocabulary(new SqlGuard(), new ScopedQueryExecutor(database, capture.logger), new FakeClock(), capture.logger);
    });

    afterAll(async () => {
      await database.onModuleDestroy();
      await fixture.stop();
    });

    it('gives Training the business units and the course providers', async () => {
      expect(await vocabulary.termsFor(training)).toEqual({ businessUnits: ['finance', 'ops', 'training'], providers: ['IFCAM'] });
    });

    it('gives every other role only the course providers', async () => {
      expect(await vocabulary.termsFor(employee)).toEqual({ businessUnits: [], providers: ['IFCAM'] });
    });
  });

  it('reads the terms once per role for five minutes from the baseline run', async () => {
    const executor = new CountingExecutor();
    const clock = new FakeClock();
    const vocabulary = vocabularyWith(executor, clock, new LogCapture());

    expect(await vocabulary.termsFor(person('training.one@example.test', 'training', 'scenario-7'))).toEqual({
      businessUnits: ['AZQORE', 'LCL'],
      providers: ['IFCAM'],
    });
    await vocabulary.termsFor(training);
    clock.advanceSeconds(299);
    await vocabulary.termsFor(training);
    expect(executor.users).toHaveLength(1);
    expect(executor.users[0]).not.toHaveProperty('scenarioId');

    clock.advanceSeconds(1);
    await vocabulary.termsFor(training);
    await vocabulary.termsFor(employee);
    expect(executor.users.map((user) => user.role)).toEqual(['training', 'training', 'employee']);
  });

  it('answers with no terms and a warning when the views cannot be read, and tries again next time', async () => {
    const executor = new CountingExecutor();
    const capture = new LogCapture();
    const vocabulary = vocabularyWith(executor, new FakeClock(), capture);
    executor.failing = true;

    expect(await vocabulary.termsFor(training)).toBe(NO_TERMS);
    expect(capture.byOperation('vocabulary.load')).toEqual([
      expect.objectContaining({ level: 'warn', outcome: 'failed', errorClass: 'Error' }),
    ]);
    expect(capture.raw()).not.toContain('database unavailable');

    executor.failing = false;
    expect((await vocabulary.termsFor(training)).businessUnits).toEqual(['AZQORE', 'LCL']);
    expect(executor.users).toHaveLength(2);
  });
});
