export type PersonKpiMetric = 'hours' | 'avg' | 'part' | 'dist' | 'status' | 'comp';

export interface PersonKpiMessages {
  readonly label: Readonly<Record<PersonKpiMetric, string>>;
  readonly line: (label: string, person: string, value: string) => string;
  readonly notAvailable: string;
  readonly missingHours: (records: string) => string;
  readonly statusCounts: (completed: string, inProgress: string, notStarted: string, missingHours: string) => string;
  readonly complianceCounts: (compliant: string, atRisk: string, nonCompliant: string) => string;
  readonly ambiguousPerson: (name: string, options: string[]) => string;
  readonly noPerson: (name: string) => string;
  readonly noKpis: (person: string) => string;
  readonly sourceLabel: string;
}

export const PERSON_KPI_ENGLISH: PersonKpiMessages = {
  label: {
    hours: 'Total training hours',
    avg: 'Average training hours',
    part: 'Individual participations',
    dist: 'Distinct courses',
    status: 'Training status',
    comp: 'Compliance rate',
  },
  line: (label, person, value) => `${label} of ${person}: ${value}`,
  notAvailable: 'N/A',
  missingHours: (records) => `${records} records have missing hours and are not counted in the hours.`,
  statusCounts: (completed, inProgress, notStarted, missingHours) =>
    `Completed ${completed}, In Progress ${inProgress}, Not Started ${notStarted}, missing hours ${missingHours}`,
  complianceCounts: (compliant, atRisk, nonCompliant) => `Compliant ${compliant}, At Risk ${atRisk}, Non-Compliant ${nonCompliant}`,
  ambiguousPerson: (name, options) => `More than one person matches "${name}". Please be more specific: ${options.join('; ')}.`,
  noPerson: (name) => `I found no person named "${name}".`,
  noKpis: (person) => `The KPIs of ${person} are not available.`,
  sourceLabel: 'Person KPIs',
};

export const PERSON_KPI_PORTUGUESE: PersonKpiMessages = {
  label: {
    hours: 'Horas totais de treinamento',
    avg: 'Média de horas de treinamento',
    part: 'Participações individuais',
    dist: 'Cursos distintos',
    status: 'Status dos treinamentos',
    comp: 'Taxa de conformidade',
  },
  line: (label, person, value) => `${label} de ${person}: ${value}`,
  notAvailable: 'N/A',
  missingHours: (records) => `${records} registros estão sem horas e não contam nas horas.`,
  statusCounts: (completed, inProgress, notStarted, missingHours) =>
    `Concluídos ${completed}, Em andamento ${inProgress}, Não iniciados ${notStarted}, sem horas ${missingHours}`,
  complianceCounts: (compliant, atRisk, nonCompliant) => `Conforme ${compliant}, Em risco ${atRisk}, Não conforme ${nonCompliant}`,
  ambiguousPerson: (name, options) => `Mais de uma pessoa corresponde a "${name}". Seja mais específico: ${options.join('; ')}.`,
  noPerson: (name) => `Não encontrei nenhuma pessoa chamada "${name}".`,
  noKpis: (person) => `Os KPIs de ${person} não estão disponíveis.`,
  sourceLabel: 'KPIs da pessoa',
};
