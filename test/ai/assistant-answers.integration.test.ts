import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FixtureDatabase } from '../support/fixture-database.js';
import { InvestigationHarness } from '../support/investigation-harness.js';
import { LogCapture } from '../support/log-capture.js';
import { RedisFixture } from '../support/redis-container.js';

const MANAGER_ONE = 'manager.one@example.test';
const MANAGER_THREE = 'manager.three@example.test';
const EMPLOYEE_A = 'report.a@example.test';
const TRAINING = 'training.one@example.test';
const FINANCE = 'finance.one@example.test';

function uuid(suffix: string): string {
  return `00000000-0000-0000-0000-${suffix.padStart(12, '0')}`;
}

describe('assistant answers (deterministic mode)', () => {
  let database: FixtureDatabase;
  let redis: RedisFixture;
  let harness: InvestigationHarness;

  beforeAll(async () => {
    database = await FixtureDatabase.startWithViews(['assistant-fixture.sql']);
    redis = await RedisFixture.start();
    const capture = new LogCapture();
    harness = await InvestigationHarness.create(
      capture,
      database.mcpDatabase(capture.logger),
      await redis.connection(capture.logger),
    );
  });

  afterAll(async () => {
    await harness.close();
    await redis.stop();
    await database.stop();
  });

  beforeEach(async () => {
    await redis.flush();
  });

  async function ask(email: string, role: string, question: string) {
    const response = await harness.ask(email, role, question);
    expect(response.status).toBe(200);
    return response.body;
  }

  describe('employee', () => {
    it('separates overdue from due soon in English', async () => {
      const overdue = await ask(EMPLOYEE_A, 'employee', 'Which of my trainings are overdue?');
      const dueSoon = await ask(EMPLOYEE_A, 'employee', 'What is due soon?');

      expect(overdue.mode).toBe('deterministic');
      expect(overdue.answer).toContain('Overdue (1):');
      expect(overdue.answer).toContain('(overdue, deadline 2000-01-01)');
      expect(overdue.answer).not.toContain('Due soon');
      expect(overdue.answer).toContain('Data as of 2030-06-01.');
      expect(overdue.dataAsOf).toBe('2030-06-01T08:00:00.000Z');
      expect(overdue.evidence).toEqual([
        {
          label: 'Overdue obligations',
          view: 'obligations',
          rowIds: [uuid('b001')],
          sourceRefs: [`compliance:obligation:${uuid('b001')}`],
        },
      ]);
      expect(dueSoon.answer).toContain('Due soon (1):');
      expect(dueSoon.answer).toContain('Privacy (due soon, deadline 2030-06-01)');
      expect(dueSoon.answer).not.toContain('Overdue');
      expect(dueSoon.evidence[0].rowIds).toEqual([uuid('b002')]);
    });

    it('answers in Portuguese when the question is in Portuguese', async () => {
      const overdue = await ask(EMPLOYEE_A, 'employee', 'Quais são os meus cursos obrigatórios em atraso?');
      const dueSoon = await ask(EMPLOYEE_A, 'employee', 'O que vence em breve?');

      expect(overdue.answer).toContain('Em atraso (1):');
      expect(overdue.answer).toContain('(em atraso, prazo 2000-01-01)');
      expect(overdue.answer).toContain('Dados de 2030-06-01.');
      expect(overdue.answer).toContain('Estão incluídas apenas as linhas que você pode ver.');
      expect(overdue.answer).not.toContain('Overdue');
      expect(overdue.evidence[0].label).toBe('Obrigações em atraso');
      expect(dueSoon.answer).toContain('A vencer em breve (1):');
      expect(dueSoon.evidence[0].rowIds).toEqual([uuid('b002')]);
    });

    it('shows both lists with their counts when the question asks for both', async () => {
      const body = await ask(EMPLOYEE_A, 'employee', 'What is overdue or due soon for me?');

      expect(body.answer).toContain('Overdue (1):');
      expect(body.answer).toContain('Due soon (1):');
      expect(body.evidence[0].rowIds).toEqual([uuid('b001'), uuid('b002')]);
    });

    it('refuses a question that names another person without disclosing anything', async () => {
      const body = await ask(EMPLOYEE_A, 'employee', 'Quais cursos em atraso tem report.b@example.test?');

      expect(body.refused).toBeUndefined();
      expect(body.evidence).toEqual([]);
      expect(body.toolCalls).toEqual([]);
      expect(body.answer).toContain('fora do seu escopo');
      expect(body.answer).not.toContain('Report B');
      expect(body.answer).not.toContain('Ethics');
    });
  });

  describe('manager', () => {
    it('ranks only direct reports by overdue obligations with the earliest deadline as tie break', async () => {
      const body = await ask(MANAGER_THREE, 'manager', 'Who has the most overdue trainings?');

      expect(body.answer).toContain('People in your team ranked by overdue obligations (top 3 of 3):');
      expect(body.answer).toContain('1. Report F: 3 overdue, earliest deadline 1999-06-01');
      expect(body.answer).toContain('2. Report E: 3 overdue, earliest deadline 2001-01-01');
      expect(body.answer).toContain('3. Report G: 1 overdue, earliest deadline 2006-01-01');
      expect(body.answer).not.toContain('Report A');
      expect(body.evidence[0].rowIds).toEqual([uuid('206'), uuid('205'), uuid('207')]);
      expect(body.evidence[0].sourceRefs).toEqual([
        `compliance:person:${uuid('206')}`,
        `compliance:person:${uuid('205')}`,
        `compliance:person:${uuid('207')}`,
      ]);
    });

    it('ranks in Portuguese and never includes the reports of another manager', async () => {
      const body = await ask(MANAGER_ONE, 'manager', 'Quem tem mais treinamentos em atraso?');

      expect(body.answer).toContain('Pessoas da sua equipe por obrigações em atraso (top 1 de 1):');
      expect(body.answer).toContain('1. Report A: 1 em atraso, prazo mais antigo 2000-01-01');
      expect(body.answer).not.toContain('Report F');
      expect(body.evidence[0].rowIds).toEqual([uuid('201')]);
    });

    it('refuses a question about someone who is not a direct report', async () => {
      const body = await ask(MANAGER_ONE, 'manager', 'Who is overdue: report.e@example.test?');

      expect(body.evidence).toEqual([]);
      expect(body.toolCalls).toEqual([]);
      expect(body.answer).toContain('outside your scope');
      expect(body.answer).not.toContain('Report E');
    });
  });

  describe('training', () => {
    it('counts the requests waiting at the Training stage including free ones', async () => {
      const english = await ask(TRAINING, 'training', 'How many requests wait for Training?');
      const portuguese = await ask(TRAINING, 'training', 'Quantos pedidos aguardam o Training?');

      expect(english.answer).toContain('Requests waiting for Training: 3 (1 paid, 2 free).');
      expect(english.answer).toContain('Privacy advanced requested by Report C on 2030-05-03 (EUR 80.00)');
      expect(english.answer).toContain('Free webinar requested by Report B on 2030-05-06 (free)');
      expect(english.evidence[0].rowIds).toEqual(['3', '6', '7']);
      expect(portuguese.answer).toContain('Pedidos a aguardar o Training: 3 (1 pagos, 2 gratuitos).');
      expect(portuguese.answer).toContain('Free webinar pedido por Report B em 2030-05-06 (gratuito)');
    });

    it('ranks the business units by the requests they send', async () => {
      const body = await ask(TRAINING, 'training', 'Which business units send the most requests?');

      expect(body.answer).toContain('Business units by number of requests sent: 3:');
      expect(body.answer.indexOf('ops: 6 requests (4 paid)')).toBeLessThan(body.answer.indexOf('finance: 1 requests (0 paid)'));
      expect(body.answer).toContain('training: 1 requests (0 paid)');
      expect(body.evidence[0].rowIds).toEqual(['ops', 'finance', 'training']);
    });

    it('reports the employee rate as the dashboard does and renders a zero denominator as N/A', async () => {
      const body = await ask(TRAINING, 'training', 'What is the compliance rate by business unit?');

      expect(body.answer).toContain('reference date 2030-06-01');
      expect(body.answer).toContain(
        'ops: employee compliance rate 62.50% (5 of 8 people); obligation compliance rate 82.50% (33 of 40 obligations)',
      );
      expect(body.answer).toContain(
        'finance: employee compliance rate N/A (no people with obligations); obligation compliance rate 90.00% (9 of 10 obligations)',
      );
      expect(body.answer).toContain(
        'training: employee compliance rate N/A (no people with obligations); obligation compliance rate N/A (no obligations)',
      );
      expect(body.answer).toContain(
        'Unknown: employee compliance rate N/A (no people with obligations); obligation compliance rate N/A (no obligations)',
      );
      expect(body.answer).not.toContain('(0 of 0');
      expect(body.answer).not.toMatch(/(^|[^0-9.])0(\.00)?%/);
      expect(body.evidence[0].view).toBe('business_unit_compliance');
    });

    it('names the metric and its denominator in Portuguese', async () => {
      const body = await ask(TRAINING, 'training', 'Qual a taxa de conformidade por unidade de negócio?');

      expect(body.answer).toContain('Taxa de conformidade de colaboradores = pessoas conformes / pessoas com obrigações');
      expect(body.answer).toContain(
        'ops: taxa de conformidade de colaboradores 62.50% (5 de 8 pessoas); taxa de conformidade de obrigações 82.50% (33 de 40 obrigações)',
      );
      expect(body.answer).toContain('training: taxa de conformidade de colaboradores N/A (sem pessoas com obrigações)');
    });

    it('summarizes the latest IFCAM synchronization without personal data', async () => {
      const english = await ask(TRAINING, 'training', 'What changed in the last IFCAM sync?');
      const portuguese = await ask(TRAINING, 'training', 'O que mudou na última sincronização IFCAM?');

      expect(english.answer).toContain('reference date 2030-06-01');
      expect(english.answer).toContain('Added: 2. Removed: 1. Modified: 3 records (4 field changes).');
      expect(english.answer).toContain('Exceptions: 0. Quarantined: 1.');
      expect(english.answer).toContain('Added: * (NEW_JOINER)');
      expect(english.answer).toContain('Modified: Business Unit (HR_REFRESH)');
      expect(english.answer).not.toContain('Secret');
      expect(english.answer).not.toContain('EXT-');
      expect(english.evidence.map((item: { view: string }) => item.view)).toEqual(['ifcam_syncs', 'ifcam_sync_changes']);
      expect(english.evidence[0].rowIds).toEqual([uuid('c002')]);
      expect(english.evidence[1].rowIds).toEqual([uuid('c201'), uuid('c202'), uuid('c203'), uuid('c204'), uuid('c205')]);
      expect(portuguese.answer).toContain('Adicionados: 2. Removidos: 1. Modificados: 3 registros (4 alterações de campo).');
    });
  });

  describe('finance', () => {
    it('keeps pending and approved separate with count and EUR sum each', async () => {
      const pending = await ask(FINANCE, 'finance', 'What is waiting for Finance?');
      const approved = await ask(FINANCE, 'finance', 'How much has Finance approved?');

      expect(pending.answer).toContain('Pending at the Finance stage: 2 requests, EUR 350.00 in total.');
      expect(pending.answer).not.toContain('Approved');
      expect(pending.evidence[0].rowIds).toEqual(['1', '2']);
      expect(approved.answer).toContain('Approved by Finance: 1 requests, EUR 40.00 in total.');
      expect(approved.answer).not.toContain('Pending');
      expect(approved.evidence[0].rowIds).toEqual(['5']);
    });

    it('answers in Portuguese', async () => {
      const pending = await ask(FINANCE, 'finance', 'O que aguarda o Finance?');
      const approved = await ask(FINANCE, 'finance', 'Quanto o Finance já aprovou?');

      expect(pending.answer).toContain('Pendentes na etapa Finance: 2 pedidos, EUR 350.00 no total.');
      expect(approved.answer).toContain('Aprovados pelo Finance: 1 pedidos, EUR 40.00 no total.');
      expect(approved.answer).toContain('Dados de 2030-06-01.');
    });

    it('refuses to answer about the learning history of a person', async () => {
      const body = await ask(FINANCE, 'finance', 'Show the learning history of Report A');

      expect(body.evidence).toEqual([]);
      expect(body.toolCalls).toEqual([]);
      expect(body.answer).toContain('I can only answer these questions without the model:');
      expect(body.answer).not.toContain('Report A');
    });
  });
});
