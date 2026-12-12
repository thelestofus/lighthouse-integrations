import type { Role } from '../../platform/auth/user-context.js';
import { ENGLISH } from './messages-en.js';
import { PORTUGUESE } from './messages-pt.js';
import type { Language } from './language.js';
import type { PersonKpiMessages } from './person-kpi-messages.js';

export interface Money {
  readonly count: number;
  readonly eur: string;
}

export interface UnitSummary {
  readonly unit: string;
  readonly referenceDate: string;
  readonly people: string;
  readonly nonCompliant: string;
  readonly atRisk: string;
  readonly compliant: string;
}

export interface Messages {
  readonly scopeNote: string;
  readonly dataDate: (date: string | null) => string;
  readonly refusalHeading: string;
  readonly outOfScope: string;
  readonly capabilities: Record<Role, string[]>;
  readonly section: (label: string, lines: string[]) => string;
  readonly list: (heading: string, empty: string, lines: string[]) => string;
  readonly overdue: string;
  readonly dueSoon: string;
  readonly obligation: (title: string, state: string, deadline: string) => string;
  readonly requestedBy: (course: string, person: string, cost: string) => string;
  readonly status: (value: string) => string;
  readonly noCalculation: string;
  readonly sourceUnavailable: string;
  readonly pendingHeading: string;
  readonly pendingLine: (title: string, status: string, deadline: string) => string;
  readonly nextDeadlineHeading: (deadline: string) => string;
  readonly noNextDeadline: (overdue: number) => string;
  readonly recommendationsHeading: string;
  readonly noRecommendations: string;
  readonly recommendationLine: (course: string, recommendedBy: string, date: string, state: string) => string;
  readonly personalStatus: (status: string, countsAsCompliant: boolean | null) => string;
  readonly obligationBreakdown: (total: string, compliant: string, atRisk: string, nonCompliant: string) => string;
  readonly completedCount: (completed: string) => string;
  readonly personalRate: (rate: string | null, compliant: string, total: string) => string;
  readonly teamAtRiskHeading: string;
  readonly noTeamAtRisk: string;
  readonly atRiskLine: (person: string, obligations: string, earliest: string) => string;
  readonly teamNonCompliantHeading: string;
  readonly noTeamNonCompliant: string;
  readonly nonCompliantLine: (person: string, obligations: string, earliest: string) => string;
  readonly noTeam: string;
  readonly teamRates: (employeeRate: string, obligationRate: string) => string;
  readonly teamHeading: (referenceDate: string) => string;
  readonly teamPeople: (people: string, compliant: string, atRisk: string, nonCompliant: string) => string;
  readonly overdueTrainingsHeading: (obligations: string, people: string, courses: string, shown: number) => string;
  readonly noOverdueTrainings: string;
  readonly overdueCourseLine: (course: string, obligations: string, people: string, earliest: string) => string;
  readonly teamDueBefore: (dueBy: string) => string;
  readonly noTeamDueBefore: (dueBy: string) => string;
  readonly ranking: (shown: number, total: number) => string;
  readonly rankingLine: (rank: number, person: string, overdue: string, earliest: string) => string;
  readonly noRanking: string;
  readonly unresolvedHeading: string;
  readonly noUnresolved: string;
  readonly unresolvedLine: (source: string, reference: string, since: string) => string;
  readonly paidCompletedHeading: string;
  readonly noPaidCompleted: string;
  readonly paidCompletedLine: (person: string, course: string, stage: string, state: string, cost: string) => string;
  readonly buHeading: (referenceDate: string) => string;
  readonly buLine: (bu: string, employeeRate: string, obligationRate: string) => string;
  readonly employeeRate: (rate: string | null, compliant: string, total: string) => string;
  readonly obligationRate: (rate: string | null, compliant: string, total: string) => string;
  readonly noBu: string;
  readonly unitPeopleHeading: (summary: UnitSummary) => string;
  readonly unitPeopleShown: (shown: number, total: string, state: string | null) => string;
  readonly unitPersonLine: (person: string, jobTitle: string, state: string, overdue: string, atRisk: string) => string;
  readonly noUnitPeople: (unit: string, state: string | null) => string;
  readonly unitMatched: (heard: string, unit: string) => string;
  readonly whichUnit: (options: string[]) => string;
  readonly unitOption: (unit: string, people: string) => string;
  readonly unnamedPerson: string;
  readonly pendingFinance: (money: Money) => string;
  readonly approvedFinance: (money: Money) => string;
  readonly requestsAtTraining: (total: number, paid: number) => string;
  readonly noRequestsAtTraining: string;
  readonly requestLine: (course: string, person: string, date: string, cost: string) => string;
  readonly freeRequest: string;
  readonly requestsByBuHeading: string;
  readonly requestsByBuLine: (bu: string, total: string, paid: string) => string;
  readonly noRequests: string;
  readonly ifcamUnavailable: string;
  readonly ifcamHeading: (referenceDate: string, ranAt: string) => string;
  readonly ifcamCounts: (added: string, removed: string, modified: string, fieldChanges: string) => string;
  readonly ifcamIssues: (exceptions: string, quarantined: string) => string;
  readonly ifcamSampleHeading: string;
  readonly ifcamSampleLine: (action: string, field: string, cause: string) => string;
  readonly reminderPrepared: (people: number, dueBy: string) => string;
  readonly reminderMessage: (dueBy: string) => string;
  readonly acceptancePrepared: (count: number) => string;
  readonly decisionColumns: readonly [string, string, string, string];
  readonly requestsToDecide: (count: number, stage: string) => string;
  readonly noRequestsToDecide: (stage: string) => string;
  readonly personKpis: PersonKpiMessages;
  readonly labels: EvidenceLabels;
}

export interface EvidenceLabels {
  readonly overdueOrDueSoon: string;
  readonly overdueOnly: string;
  readonly dueSoonOnly: string;
  readonly pending: string;
  readonly nextDeadline: string;
  readonly recommendations: string;
  readonly personalCompliance: string;
  readonly atRiskPeople: string;
  readonly nonCompliantPeople: string;
  readonly teamCompliance: string;
  readonly overdueTrainings: string;
  readonly dueBy: (dueBy: string) => string;
  readonly ranking: string;
  readonly unresolved: string;
  readonly paidCompleted: string;
  readonly businessUnits: string;
  readonly unitPeople: (unit: string) => string;
  readonly units: string;
  readonly financePending: string;
  readonly financeApproved: string;
  readonly requestsAtTraining: string;
  readonly requestsByBu: string;
  readonly ifcamSync: string;
  readonly ifcamChanges: string;
}

export function messagesFor(language: Language): Messages {
  return language === 'pt' ? PORTUGUESE : ENGLISH;
}
