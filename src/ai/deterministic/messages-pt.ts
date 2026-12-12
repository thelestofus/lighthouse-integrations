import type { Messages } from './messages.js';
import { PERSON_KPI_PORTUGUESE } from './person-kpi-messages.js';


const OBLIGATION_STATES: Readonly<Record<string, string>> = { OVERDUE: 'em atraso', DUE_SOON: 'a vencer em breve' };

const PT_STATUSES: Readonly<Record<string, string>> = {
  COMPLIANT: 'Conforme',
  AT_RISK: 'Em risco',
  NON_COMPLIANT: 'Não conforme',
  UNRESOLVED: 'Por resolver',
  NOT_APPLICABLE: 'Não aplicável',
};
const PT_RECOMMENDATION_STATES: Readonly<Record<string, string>> = { ASSIGNED: 'pendente', ACCEPTED: 'aceita', DECLINED: 'recusada' };

export const PORTUGUESE: Messages = {
  scopeNote: 'Estão incluídas apenas as linhas que você pode ver.',
  dataDate: (date) => (date === null ? 'A data dos dados não está disponível.' : `Dados de ${date}.`),
  refusalHeading: 'Sem o modelo, só consigo responder a estas perguntas:',
  outOfScope: 'Essa pergunta se refere a dados fora do seu escopo, então não posso respondê-la.',
  capabilities: {
    employee: [
      'Quais são os meus cursos obrigatórios em atraso?',
      'O que vence em breve?',
      'O que está em atraso ou vence em breve para mim?',
      'Aceitar as minhas recomendações pendentes',
      'Quais são os meus treinamentos obrigatórios pendentes?',
      'Qual é o meu próximo prazo?',
      'Qual é a minha conformidade?',
      'Quais cursos me foram recomendados?',
    ],
    manager: [
      'Quem da minha equipe está em risco ou em atraso?',
      'Quem tem mais treinamentos em atraso?',
      'Quem da minha equipe tem cursos com prazo até sexta?',
      'Lembrar quem tem um curso com prazo até sexta',
      'Quais subordinados estão Em risco?',
      'Quais subordinados estão Não conformes?',
      'Qual é a conformidade da minha equipe?',
    ],
    training: [
      'Qual a taxa de conformidade por unidade de negócio?',
      'Quem da unidade de negócio <nome> está Em risco?',
      'Quantos pedidos aguardam o Training?',
      'Quais unidades de negócio enviam mais pedidos?',
      'O que mudou na última sincronização IFCAM?',
      'Quais identidades estão por resolver?',
      'Quais pedidos pagos são de cursos que a pessoa já concluiu?',
      'Analisar a certificação <id>',
      'Quais treinamentos estão vencidos?',
      'Quais são as mudanças e exceções do IFCAM?',
    ],
    finance: ['O que aguarda o Finance?', 'Quanto o Finance já aprovou?', 'Analisar o pedido pago <id>'],
  },
  section: (label, lines) => (lines.length === 0 ? `${label} (0): nenhum.` : [`${label} (${lines.length}):`, ...lines].join('\n')),
  list: (heading, empty, lines) => (lines.length === 0 ? empty : [`${heading} ${lines.length}:`, ...lines].join('\n')),
  overdue: 'Em atraso',
  dueSoon: 'A vencer em breve',
  obligation: (title, state, deadline) => `${title} (${OBLIGATION_STATES[state] ?? state}, prazo ${deadline})`,
  requestedBy: (course, person, cost) => `${course} pedido por ${person} (${cost})`,
  status: (value) => PT_STATUSES[value] ?? value,
  noCalculation: 'Não há cálculo de conformidade disponível para o cenário selecionado, então não posso responder. Isso não significa que não haja resultados.',
  sourceUnavailable: 'Não consegui ler os dados necessários para esta pergunta, então não posso responder. Isso não significa que não haja resultados.',
  pendingHeading: 'Treinamentos obrigatórios pendentes',
  pendingLine: (title, status, deadline) => `${title} (${status}, prazo ${deadline})`,
  nextDeadlineHeading: (deadline) => `O seu próximo prazo é ${deadline}:`,
  noNextDeadline: (overdue) =>
    overdue === 0
      ? 'Você não tem prazo futuro: nenhum treinamento obrigatório está pendente.'
      : `Você não tem prazo futuro. ${overdue} treinamentos obrigatórios já passaram do prazo (Não conforme).`,
  recommendationsHeading: 'Os seus cursos recomendados:',
  noRecommendations: 'Você não tem cursos recomendados.',
  recommendationLine: (course, recommendedBy, date, state) => `${course} (recomendado por ${recommendedBy} em ${date}, ${PT_RECOMMENDATION_STATES[state] ?? state})`,
  personalStatus: (status, countsAsCompliant) =>
    `O seu estado de conformidade: ${status}. ${
      countsAsCompliant === null
        ? 'Não faz parte da taxa de conformidade.'
        : countsAsCompliant
          ? 'Conta como conforme na taxa de conformidade.'
          : 'Não conta como conforme na taxa de conformidade.'
    }`,
  obligationBreakdown: (total, compliant, atRisk, nonCompliant) =>
    `Obrigações: ${total} (${compliant} Conformes, ${atRisk} Em risco, ${nonCompliant} Não conformes).`,
  completedCount: (completed) => `Concluídas: ${completed}.`,
  personalRate: (rate, compliant, total) =>
    `Taxa de conformidade de obrigações (obrigações que não são Não conformes): ${rate === null ? 'N/A (sem obrigações)' : `${rate}% (${compliant} de ${total} obrigações)`}.`,
  teamAtRiskHeading: 'Pessoas da equipe Em risco:',
  noTeamAtRisk: 'Ninguém da sua equipe está Em risco.',
  atRiskLine: (person, obligations, earliest) => `${person}: ${obligations} obrigações Em risco, prazo mais antigo ${earliest}`,
  teamNonCompliantHeading: 'Pessoas da equipe Não conformes:',
  noTeamNonCompliant: 'Ninguém da sua equipe está Não conforme.',
  nonCompliantLine: (person, obligations, earliest) => `${person}: ${obligations} obrigações Não conformes, prazo mais antigo ${earliest}`,
  noTeam: 'Você não tem subordinados diretos ativos no cálculo selecionado.',
  teamRates: (employeeRate, obligationRate) => `Taxa de conformidade de colaboradores: ${employeeRate}. Taxa de conformidade de obrigações: ${obligationRate}.`,
  teamHeading: (referenceDate) =>
    `Conformidade da equipe, execução de referência com data ${referenceDate}. Taxa de conformidade de colaboradores = (pessoas Conformes + Em risco) / pessoas com obrigações (o valor do painel); Em risco conta como conforme e é mostrado à parte de Não conforme:`,
  teamPeople: (people, compliant, atRisk, nonCompliant) =>
    `Subordinados diretos: ${people} (${compliant} Conformes, ${atRisk} Em risco, ${nonCompliant} Não conformes).`,
  overdueTrainingsHeading: (obligations, people, courses, shown) =>
    `Treinamentos vencidos (obrigações Não conformes): ${obligations} obrigações de ${people} pessoas em ${courses} cursos (top ${shown} cursos):`,
  noOverdueTrainings: 'Não há treinamentos vencidos.',
  overdueCourseLine: (course, obligations, people, earliest) => `${course}: ${obligations} vencidos, ${people} pessoas, prazo mais antigo ${earliest}`,
  teamDueBefore: (dueBy) => `Cursos em aberto da sua equipe com prazo até ${dueBy}:`,
  noTeamDueBefore: (dueBy) => `Ninguém da sua equipe tem cursos em aberto com prazo até ${dueBy}.`,
  ranking: (shown, total) => `Pessoas da sua equipe por obrigações em atraso (top ${shown} de ${total}):`,
  rankingLine: (rank, person, overdue, earliest) => `${rank}. ${person}: ${overdue} em atraso, prazo mais antigo ${earliest}`,
  noRanking: 'Ninguém da sua equipe tem obrigações em atraso.',
  unresolvedHeading: 'Identidades por resolver:',
  noUnresolved: 'Não há identidades por resolver.',
  unresolvedLine: (source, reference, since) => `${source} ${reference} (desde ${since})`,
  paidCompletedHeading: 'Pedidos pagos de cursos já concluídos:',
  noPaidCompleted: 'Nenhum pedido pago é de um curso já concluído.',
  paidCompletedLine: (person, course, stage, state, cost) => `${person}: ${course} (${stage}, ${state}, EUR ${cost})`,
  buHeading: (referenceDate) =>
    `Conformidade por unidade de negócio, execução de referência com data ${referenceDate}. Taxa de conformidade de colaboradores = pessoas conformes / pessoas com obrigações (o valor do painel); taxa de conformidade de obrigações = obrigações conformes / obrigações:`,
  buLine: (bu, employeeRate, obligationRate) =>
    `${bu}: taxa de conformidade de colaboradores ${employeeRate}; taxa de conformidade de obrigações ${obligationRate}`,
  employeeRate: (rate, compliant, total) =>
    rate === null ? 'N/A (sem pessoas com obrigações)' : `${rate}% (${compliant} de ${total} pessoas)`,
  obligationRate: (rate, compliant, total) =>
    rate === null ? 'N/A (sem obrigações)' : `${rate}% (${compliant} de ${total} obrigações)`,
  noBu: 'Não há dados de conformidade disponíveis.',
  unitPeopleHeading: ({ unit, referenceDate, people, nonCompliant, atRisk, compliant }) =>
    `${unit}, execução de referência com data ${referenceDate}: ${people} pessoas ativas (${nonCompliant} Não conformes, ${atRisk} Em risco, ${compliant} Conformes).`,
  unitPeopleShown: (shown, total, state) =>
    state === null
      ? `${shown} de ${total} pessoas, primeiro as Não conformes com mais obrigações vencidas:`
      : `${shown} de ${total} pessoas com estado ${state}:`,
  unitPersonLine: (person, jobTitle, state, overdue, atRisk) =>
    `${person}${jobTitle === '' ? '' : ` (${jobTitle})`}: ${state}; ${overdue} vencidas, ${atRisk} Em risco`,
  noUnitPeople: (unit, state) => (state === null ? `Não há pessoas ativas em ${unit}.` : `Não há pessoas com estado ${state} em ${unit}.`),
  unitMatched: (heard, unit) => `Entendi "${heard}" como ${unit}, o nome de unidade de negócio mais próximo.`,
  whichUnit: (options) => `Qual unidade de negócio? As unidades com pessoas ativas são: ${options.join(', ')}.`,
  unitOption: (unit, people) => `${unit} (${people} pessoas)`,
  unnamedPerson: 'Pessoa sem nome no RH',
  pendingFinance: ({ count, eur }) => `Pendentes na etapa Finance: ${count} pedidos, EUR ${eur} no total.`,
  approvedFinance: ({ count, eur }) => `Aprovados pelo Finance: ${count} pedidos, EUR ${eur} no total.`,
  requestsAtTraining: (total, paid) => `Pedidos a aguardar o Training: ${total} (${paid} pagos, ${total - paid} gratuitos).`,
  noRequestsAtTraining: 'Nenhum pedido aguarda o Training.',
  requestLine: (course, person, date, cost) => `${course} pedido por ${person} em ${date} (${cost})`,
  freeRequest: 'gratuito',
  requestsByBuHeading: 'Unidades de negócio por número de pedidos enviados:',
  requestsByBuLine: (bu, total, paid) => `${bu}: ${total} pedidos (${paid} pagos)`,
  noRequests: 'Ainda não foi enviado nenhum pedido de formação.',
  ifcamUnavailable: 'Ainda não há nenhuma sincronização IFCAM disponível.',
  ifcamHeading: (referenceDate, ranAt) => `Última sincronização IFCAM (data de referência ${referenceDate}, executada em ${ranAt}):`,
  ifcamCounts: (added, removed, modified, fieldChanges) =>
    `Adicionados: ${added}. Removidos: ${removed}. Modificados: ${modified} registros (${fieldChanges} alterações de campo).`,
  ifcamIssues: (exceptions, quarantined) => `Exceções: ${exceptions}. Em quarentena: ${quarantined}.`,
  ifcamSampleHeading: 'Amostra de alterações:',
  ifcamSampleLine: (action, field, cause) => `${action}: ${field} (${cause})`,
  reminderPrepared: (people, dueBy) =>
    `Preparei um lembrete para ${people} pessoas com cursos em aberto com prazo até ${dueBy}. Nada foi enviado.`,
  reminderMessage: (dueBy) =>
    `Olá, este é um lembrete de que você tem cursos de treinamento com prazo até ${dueBy}. Conclua-os antes do prazo.`,
  acceptancePrepared: (count) => `Preparei a aceitação de ${count} recomendações pendentes. Nada foi aceito.`,
  decisionColumns: ['Pedido', 'Pessoa', 'Curso', 'Custo'],
  requestsToDecide: (count, stage) => `${count} pedidos aguardam a sua decisão na etapa ${stage}. Use os botões abaixo para decidir.`,
  noRequestsToDecide: (stage) => `Nada aguarda a sua decisão na etapa ${stage}.`,
  personKpis: PERSON_KPI_PORTUGUESE,
  labels: {
    overdueOrDueSoon: 'Obrigações em atraso ou a vencer em breve',
    overdueOnly: 'Obrigações em atraso',
    dueSoonOnly: 'Obrigações a vencer em breve',
    pending: 'Treinamentos obrigatórios pendentes',
    nextDeadline: 'Próximo prazo',
    recommendations: 'Cursos recomendados',
    personalCompliance: 'Conformidade pessoal',
    atRiskPeople: 'Pessoas da equipe Em risco',
    nonCompliantPeople: 'Pessoas da equipe Não conformes',
    teamCompliance: 'Conformidade da equipe',
    overdueTrainings: 'Treinamentos vencidos por curso',
    dueBy: (dueBy) => `Obrigações em aberto com prazo até ${dueBy}`,
    ranking: 'Obrigações em atraso dos seus subordinados diretos',
    unresolved: 'Identidades por resolver',
    paidCompleted: 'Pedidos pagos de cursos concluídos',
    businessUnits: 'Taxa de conformidade por unidade de negócio',
    unitPeople: (unit) => `Pessoas de ${unit}`,
    units: 'Unidades de negócio com pessoas ativas',
    financePending: 'Pedidos pendentes no Finance',
    financeApproved: 'Pedidos aprovados pelo Finance',
    requestsAtTraining: 'Pedidos a aguardar o Training',
    requestsByBu: 'Pedidos por unidade de negócio',
    ifcamSync: 'Última sincronização IFCAM',
    ifcamChanges: 'Amostra de alterações IFCAM',
  },
};
