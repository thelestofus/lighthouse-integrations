import { describe, expect, it } from 'vitest';
import { ACTION_INTENTS, detectIntent } from '../../src/ai/deterministic/intent-detector.js';
import type { Role } from '../../src/platform/auth/user-context.js';

const MONDAY = new Date('2030-05-20T09:00:00Z');

describe('detectIntent', () => {
  it.each<[Role, string, object]>([
    ['employee', 'What is overdue or due soon for me?', { name: 'MY_OBLIGATIONS' }],
    ['employee', 'Please accept my pending recommendations', { name: 'ACCEPT_RECOMMENDATIONS' }],
    ['manager', 'Who in my team is at risk or overdue?', { name: 'TEAM_AT_RISK_OR_NON_COMPLIANT' }],
    ['manager', 'Who has courses due before 2030-07-01?', { name: 'TEAM_DUE_BEFORE', dueBy: '2030-07-01' }],
    ['manager', 'Who has courses due before Friday?', { name: 'TEAM_DUE_BEFORE', dueBy: '2030-05-24' }],
    ['manager', 'Remind who has a course due by Friday', { name: 'REMIND_TEAM', dueBy: '2030-05-24' }],
    ['manager', 'Remind the team about courses due tomorrow', { name: 'REMIND_TEAM', dueBy: '2030-05-21' }],
    ['training', 'What is the compliance rate by BU?', { name: 'COMPLIANCE_BY_BU' }],
    ['training', 'Which identities are unresolved?', { name: 'UNRESOLVED_IDENTITIES' }],
    ['training', 'Paid requests for courses already completed', { name: 'PAID_FOR_COMPLETED' }],
    ['training', 'Analyze certification CERT-1', { name: 'REVIEW_CERTIFICATION', targetId: 'CERT-1' }],
    ['finance', 'Which paid requests are pending at the finance stage?', { name: 'PENDING_FINANCE_REQUESTS' }],
    ['finance', 'Decide paid request 42', { name: 'REVIEW_PAID_REQUEST', targetId: '42' }],
    ['employee', 'Which of my trainings are overdue?', { name: 'MY_OVERDUE' }],
    ['employee', 'What is due soon?', { name: 'MY_DUE_SOON' }],
    ['employee', 'Quais são os meus cursos obrigatórios em atraso?', { name: 'MY_OVERDUE' }],
    ['employee', 'O que vence em breve?', { name: 'MY_DUE_SOON' }],
    ['employee', 'O QUE ESTÁ EM ATRASO OU VENCE EM BREVE?', { name: 'MY_OBLIGATIONS' }],
    ['employee', 'Aceite as minhas recomendações pendentes', { name: 'ACCEPT_RECOMMENDATIONS' }],
    ['manager', 'Who has the most overdue trainings?', { name: 'TEAM_OVERDUE_RANKING' }],
    ['manager', 'Quem tem mais treinamentos em atraso?', { name: 'TEAM_OVERDUE_RANKING' }],
    ['manager', 'Quem da equipe está em risco?', { name: 'TEAM_AT_RISK' }],
    ['manager', 'Lembre quem tem um curso com prazo até sexta', { name: 'REMIND_TEAM', dueBy: '2030-05-24' }],
    ['manager', 'Quem tem cursos com prazo até amanhã?', { name: 'TEAM_DUE_BEFORE', dueBy: '2030-05-21' }],
    ['training', 'How many requests wait for Training?', { name: 'REQUESTS_AT_TRAINING' }],
    ['training', 'Quantos pedidos aguardam o Training?', { name: 'REQUESTS_AT_TRAINING' }],
    ['training', 'Which business units send the most requests?', { name: 'REQUESTS_BY_BU' }],
    ['training', 'Quais unidades de negócio enviam mais pedidos?', { name: 'REQUESTS_BY_BU' }],
    ['training', 'Qual a taxa de conformidade por unidade de negócio?', { name: 'COMPLIANCE_BY_BU' }],
    ['training', 'What changed in the last IFCAM sync?', { name: 'IFCAM_LAST_SYNC' }],
    ['training', 'O que mudou na última sincronização IFCAM?', { name: 'IFCAM_LAST_SYNC' }],
    ['finance', 'What is waiting for Finance?', { name: 'PENDING_FINANCE_REQUESTS' }],
    ['finance', 'O que aguarda o Finance?', { name: 'PENDING_FINANCE_REQUESTS' }],
    ['finance', 'How much has Finance approved?', { name: 'FINANCE_APPROVED' }],
    ['finance', 'Quanto o Finance já aprovou?', { name: 'FINANCE_APPROVED' }],
    ['manager', 'Approve the pending requests', { name: 'DECIDE_REQUESTS' }],
    ['manager', 'aprova pf', { name: 'DECIDE_REQUESTS' }],
    ['manager', 'Rejeita todos', { name: 'DECIDE_REQUESTS' }],
    ['manager', 'quero recusar', { name: 'DECIDE_REQUESTS' }],
    ['manager', 'Which requests are pending?', { name: 'MANAGER_PENDING_REQUESTS' }],
    ['manager', 'Quais pedidos estão aguardando minha aprovação?', { name: 'MANAGER_PENDING_REQUESTS' }],
    ['manager', 'Quais solicitações pendentes eu tenho?', { name: 'MANAGER_PENDING_REQUESTS' }],
    ['training', 'Please approve them', { name: 'DECIDE_REQUESTS' }],
    ['training', 'aprovem os pedidos', { name: 'DECIDE_REQUESTS' }],
    ['finance', 'reject', { name: 'DECIDE_REQUESTS' }],
    ['finance', 'aprovar', { name: 'DECIDE_REQUESTS' }],
    ['finance', 'recuse os pedidos', { name: 'DECIDE_REQUESTS' }],
    ['finance', 'Approve request 42', { name: 'REVIEW_PAID_REQUEST', targetId: '42' }],
    ['finance', 'Reject request 42', { name: 'REVIEW_PAID_REQUEST', targetId: '42' }],
    ['finance', 'Quanto o Finance aprovou?', { name: 'FINANCE_APPROVED' }],
    ['finance', 'Which requests were approved?', { name: 'FINANCE_APPROVED' }],
    ['finance', 'O que foi aprovado pelo Finance?', { name: 'FINANCE_APPROVED' }],
    ['employee', 'What are my pending mandatory trainings?', { name: 'MY_PENDING_TRAININGS' }],
    ['employee', 'Quais são os meus treinamentos obrigatórios pendentes?', { name: 'MY_PENDING_TRAININGS' }],
    ['employee', 'What is my next deadline?', { name: 'MY_NEXT_DEADLINE' }],
    ['employee', 'Qual é o meu próximo prazo?', { name: 'MY_NEXT_DEADLINE' }],
    ['employee', 'What is my compliance?', { name: 'MY_COMPLIANCE' }],
    ['employee', 'Qual é a minha conformidade?', { name: 'MY_COMPLIANCE' }],
    ['employee', 'Which courses are recommended to me?', { name: 'MY_RECOMMENDATIONS' }],
    ['employee', 'Quais cursos me foram recomendados?', { name: 'MY_RECOMMENDATIONS' }],
    ['manager', 'Who in my team is At Risk?', { name: 'TEAM_AT_RISK' }],
    ['manager', 'Quais subordinados estão Em risco?', { name: 'TEAM_AT_RISK' }],
    ['manager', 'Who in my team is Non-Compliant?', { name: 'TEAM_NON_COMPLIANT' }],
    ['manager', 'Quais subordinados estão Não conformes?', { name: 'TEAM_NON_COMPLIANT' }],
    ['manager', 'What is my team compliance?', { name: 'TEAM_COMPLIANCE' }],
    ['manager', 'Qual é a conformidade da minha equipe?', { name: 'TEAM_COMPLIANCE' }],
    ['training', 'Which trainings are overdue?', { name: 'OVERDUE_TRAININGS' }],
    ['training', 'Quais treinamentos estão vencidos?', { name: 'OVERDUE_TRAININGS' }],
    ['training', 'What are the IFCAM changes and exceptions?', { name: 'IFCAM_LAST_SYNC' }],
    ['training', 'Quais são as mudanças e exceções do IFCAM?', { name: 'IFCAM_LAST_SYNC' }],
  ])('maps %s question "%s"', (role, question, expected) => {
    expect(detectIntent(role, question, MONDAY)).toEqual(expected);
  });

  it('resolves a weekday that is today to today', () => {
    expect(detectIntent('manager', 'Remind who has a course due by Monday', MONDAY)).toEqual({
      name: 'REMIND_TEAM',
      dueBy: '2030-05-20',
    });
  });

  it.each<[Role, string]>([
    ['employee', 'Tell me a joke'],
    ['manager', 'Remind everyone about courses'],
    ['training', 'Analyze certification'],
    ['finance', 'Analyze paid request'],
    ['finance', 'What is the weather?'],
    ['finance', 'Show the learning history of Report A'],
    ['employee', 'Quem da minha equipe está em risco?'],
    ['finance', 'What is my compliance?'],
    ['finance', 'Which trainings are overdue?'],
    ['employee', 'aprova pf'],
    ['manager', 'Approve request 42'],
    ['training', 'Approve certification CERT-1'],
  ])('does not map %s question "%s"', (role, question) => {
    expect(detectIntent(role, question, MONDAY)).toBeUndefined();
  });

  it('never maps a plain recommendations question to an action', () => {
    expect(detectIntent('employee', 'Show my recommendations', MONDAY)).toEqual({ name: 'MY_RECOMMENDATIONS' });
    expect(ACTION_INTENTS.has('MY_RECOMMENDATIONS')).toBe(false);
  });

  it('never gives a role the intents of another role', () => {
    expect(detectIntent('employee', 'Who in my team is at risk?', MONDAY)).toBeUndefined();
    expect(detectIntent('finance', 'Analyze certification CERT-1', MONDAY)).toBeUndefined();
  });
});
