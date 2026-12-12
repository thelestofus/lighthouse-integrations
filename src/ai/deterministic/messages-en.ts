import type { Messages } from './messages.js';
import { PERSON_KPI_ENGLISH } from './person-kpi-messages.js';


const OBLIGATION_STATES: Readonly<Record<string, string>> = { OVERDUE: 'overdue', DUE_SOON: 'due soon' };

const EN_STATUSES: Readonly<Record<string, string>> = {
  COMPLIANT: 'Compliant',
  AT_RISK: 'At Risk',
  NON_COMPLIANT: 'Non-Compliant',
  UNRESOLVED: 'Unresolved',
  NOT_APPLICABLE: 'Not Applicable',
};
const EN_RECOMMENDATION_STATES: Readonly<Record<string, string>> = { ASSIGNED: 'pending', ACCEPTED: 'accepted', DECLINED: 'declined' };

export const ENGLISH: Messages = {
  scopeNote: 'Only the rows you are allowed to see are included.',
  dataDate: (date) => (date === null ? 'The data date is unavailable.' : `Data as of ${date}.`),
  refusalHeading: 'I can only answer these questions without the model:',
  outOfScope: 'That question refers to data outside your scope, so I cannot answer it.',
  capabilities: {
    employee: [
      'Which of my trainings are overdue?',
      'What is due soon?',
      'What is overdue or due soon for me?',
      'Accept my pending recommendations',
      'What are my pending mandatory trainings?',
      'What is my next deadline?',
      'What is my compliance?',
      'Which courses are recommended to me?',
    ],
    manager: [
      'Who in my team is at risk or overdue?',
      'Who has the most overdue trainings?',
      'Who in my team has courses due before Friday?',
      'Remind who has a course due by Friday',
      'Who in my team is At Risk?',
      'Who in my team is Non-Compliant?',
      'What is my team compliance?',
    ],
    training: [
      'What is the compliance rate by business unit?',
      'Who in the business unit <name> is At Risk?',
      'How many requests wait for Training?',
      'Which business units send the most requests?',
      'What changed in the last IFCAM sync?',
      'Which identities are unresolved?',
      'Which paid requests are for courses the person already completed?',
      'Analyze certification <id>',
      'Which trainings are overdue?',
      'What are the IFCAM changes and exceptions?',
    ],
    finance: ['What is waiting for Finance?', 'How much has Finance approved?', 'Analyze paid request <id>'],
  },
  section: (label, lines) => (lines.length === 0 ? `${label} (0): none.` : [`${label} (${lines.length}):`, ...lines].join('\n')),
  list: (heading, empty, lines) => (lines.length === 0 ? empty : [`${heading} ${lines.length}:`, ...lines].join('\n')),
  overdue: 'Overdue',
  dueSoon: 'Due soon',
  obligation: (title, state, deadline) => `${title} (${OBLIGATION_STATES[state] ?? state}, deadline ${deadline})`,
  requestedBy: (course, person, cost) => `${course} requested by ${person} (${cost})`,
  status: (value) => EN_STATUSES[value] ?? value,
  noCalculation: 'There is no compliance calculation available for the selected scenario, so I cannot answer. This does not mean there are no results.',
  sourceUnavailable: 'I could not read the data needed for this question, so I cannot answer. This does not mean there are no results.',
  pendingHeading: 'Pending mandatory trainings',
  pendingLine: (title, status, deadline) => `${title} (${status}, deadline ${deadline})`,
  nextDeadlineHeading: (deadline) => `Your next deadline is ${deadline}:`,
  noNextDeadline: (overdue) =>
    overdue === 0
      ? 'You have no upcoming deadline: no mandatory training is pending.'
      : `You have no upcoming deadline. ${overdue} mandatory trainings are already past their deadline (Non-Compliant).`,
  recommendationsHeading: 'Your recommended courses:',
  noRecommendations: 'You have no recommended courses.',
  recommendationLine: (course, recommendedBy, date, state) => `${course} (recommended by ${recommendedBy} on ${date}, ${EN_RECOMMENDATION_STATES[state] ?? state})`,
  personalStatus: (status, countsAsCompliant) =>
    `Your compliance status: ${status}. ${
      countsAsCompliant === null
        ? 'It is not part of the compliance rate.'
        : countsAsCompliant
          ? 'It counts as compliant in the compliance rate.'
          : 'It does not count as compliant in the compliance rate.'
    }`,
  obligationBreakdown: (total, compliant, atRisk, nonCompliant) =>
    `Obligations: ${total} (${compliant} Compliant, ${atRisk} At Risk, ${nonCompliant} Non-Compliant).`,
  completedCount: (completed) => `Completed: ${completed}.`,
  personalRate: (rate, compliant, total) =>
    `Obligation compliance rate (obligations that are not Non-Compliant): ${rate === null ? 'N/A (no obligations)' : `${rate}% (${compliant} of ${total} obligations)`}.`,
  teamAtRiskHeading: 'Team members At Risk:',
  noTeamAtRisk: 'Nobody in your team is At Risk.',
  atRiskLine: (person, obligations, earliest) => `${person}: ${obligations} At Risk obligations, earliest deadline ${earliest}`,
  teamNonCompliantHeading: 'Team members Non-Compliant:',
  noTeamNonCompliant: 'Nobody in your team is Non-Compliant.',
  nonCompliantLine: (person, obligations, earliest) => `${person}: ${obligations} Non-Compliant obligations, earliest deadline ${earliest}`,
  noTeam: 'You have no active direct reports in the selected calculation.',
  teamRates: (employeeRate, obligationRate) => `Employee compliance rate: ${employeeRate}. Obligation compliance rate: ${obligationRate}.`,
  teamHeading: (referenceDate) =>
    `Team compliance, calculation run with reference date ${referenceDate}. Employee compliance rate = (Compliant + At Risk people) / people with obligations (the dashboard figure); At Risk counts as compliant and is shown apart from Non-Compliant:`,
  teamPeople: (people, compliant, atRisk, nonCompliant) =>
    `Direct reports: ${people} (${compliant} Compliant, ${atRisk} At Risk, ${nonCompliant} Non-Compliant).`,
  overdueTrainingsHeading: (obligations, people, courses, shown) =>
    `Overdue trainings (Non-Compliant obligations): ${obligations} obligations of ${people} people across ${courses} courses (top ${shown} courses):`,
  noOverdueTrainings: 'There are no overdue trainings.',
  overdueCourseLine: (course, obligations, people, earliest) => `${course}: ${obligations} overdue, ${people} people, earliest deadline ${earliest}`,
  teamDueBefore: (dueBy) => `Open courses in your team due by ${dueBy}:`,
  noTeamDueBefore: (dueBy) => `Nobody in your team has open courses due by ${dueBy}.`,
  ranking: (shown, total) => `People in your team ranked by overdue obligations (top ${shown} of ${total}):`,
  rankingLine: (rank, person, overdue, earliest) => `${rank}. ${person}: ${overdue} overdue, earliest deadline ${earliest}`,
  noRanking: 'Nobody in your team has overdue obligations.',
  unresolvedHeading: 'Unresolved identities:',
  noUnresolved: 'There are no unresolved identities.',
  unresolvedLine: (source, reference, since) => `${source} ${reference} (since ${since})`,
  paidCompletedHeading: 'Paid requests for courses already completed:',
  noPaidCompleted: 'No paid request is for a course already completed.',
  paidCompletedLine: (person, course, stage, state, cost) => `${person}: ${course} (${stage}, ${state}, EUR ${cost})`,
  buHeading: (referenceDate) =>
    `Compliance by business unit, calculation run with reference date ${referenceDate}. Employee compliance rate = compliant people / people with obligations (the dashboard figure); obligation compliance rate = compliant obligations / obligations:`,
  buLine: (bu, employeeRate, obligationRate) => `${bu}: employee compliance rate ${employeeRate}; obligation compliance rate ${obligationRate}`,
  employeeRate: (rate, compliant, total) =>
    rate === null ? 'N/A (no people with obligations)' : `${rate}% (${compliant} of ${total} people)`,
  obligationRate: (rate, compliant, total) =>
    rate === null ? 'N/A (no obligations)' : `${rate}% (${compliant} of ${total} obligations)`,
  noBu: 'No compliance data is available.',
  unitPeopleHeading: ({ unit, referenceDate, people, nonCompliant, atRisk, compliant }) =>
    `${unit}, calculation run with reference date ${referenceDate}: ${people} active people (${nonCompliant} Non-Compliant, ${atRisk} At Risk, ${compliant} Compliant).`,
  unitPeopleShown: (shown, total, state) =>
    state === null
      ? `Showing ${shown} of ${total} people, Non-Compliant and most overdue first:`
      : `Showing ${shown} of ${total} people in state ${state}:`,
  unitPersonLine: (person, jobTitle, state, overdue, atRisk) =>
    `${person}${jobTitle === '' ? '' : ` (${jobTitle})`}: ${state}; ${overdue} overdue, ${atRisk} At Risk`,
  noUnitPeople: (unit, state) => (state === null ? `There are no active people in ${unit}.` : `There are no people in state ${state} in ${unit}.`),
  unitMatched: (heard, unit) => `I read "${heard}" as ${unit}, the closest business unit name.`,
  whichUnit: (options) => `Which business unit? The business units with active people are: ${options.join(', ')}.`,
  unitOption: (unit, people) => `${unit} (${people} people)`,
  unnamedPerson: 'Person without a name in HR',
  pendingFinance: ({ count, eur }) => `Pending at the Finance stage: ${count} requests, EUR ${eur} in total.`,
  approvedFinance: ({ count, eur }) => `Approved by Finance: ${count} requests, EUR ${eur} in total.`,
  requestsAtTraining: (total, paid) => `Requests waiting for Training: ${total} (${paid} paid, ${total - paid} free).`,
  noRequestsAtTraining: 'No request is waiting for Training.',
  requestLine: (course, person, date, cost) => `${course} requested by ${person} on ${date} (${cost})`,
  freeRequest: 'free',
  requestsByBuHeading: 'Business units by number of requests sent:',
  requestsByBuLine: (bu, total, paid) => `${bu}: ${total} requests (${paid} paid)`,
  noRequests: 'No training requests have been sent yet.',
  ifcamUnavailable: 'No IFCAM synchronization is available yet.',
  ifcamHeading: (referenceDate, ranAt) => `Last IFCAM synchronization (reference date ${referenceDate}, ran at ${ranAt}):`,
  ifcamCounts: (added, removed, modified, fieldChanges) =>
    `Added: ${added}. Removed: ${removed}. Modified: ${modified} records (${fieldChanges} field changes).`,
  ifcamIssues: (exceptions, quarantined) => `Exceptions: ${exceptions}. Quarantined: ${quarantined}.`,
  ifcamSampleHeading: 'Sample of changes:',
  ifcamSampleLine: (action, field, cause) => `${action}: ${field} (${cause})`,
  reminderPrepared: (people, dueBy) =>
    `Prepared a reminder for ${people} people with open courses due by ${dueBy}. Nothing was sent.`,
  reminderMessage: (dueBy) =>
    `Hello, this is a reminder that you have training courses due by ${dueBy}. Please complete them before the deadline.`,
  acceptancePrepared: (count) => `Prepared the acceptance of ${count} pending recommendations. Nothing was accepted.`,
  decisionColumns: ['Request', 'Person', 'Course', 'Cost'],
  requestsToDecide: (count, stage) => `${count} requests are waiting for your decision at stage ${stage}. Use the buttons below to decide.`,
  noRequestsToDecide: (stage) => `Nothing is waiting for your decision at stage ${stage}.`,
  personKpis: PERSON_KPI_ENGLISH,
  labels: {
    overdueOrDueSoon: 'Overdue or due soon obligations',
    overdueOnly: 'Overdue obligations',
    dueSoonOnly: 'Due soon obligations',
    pending: 'Pending mandatory trainings',
    nextDeadline: 'Next deadline',
    recommendations: 'Recommended courses',
    personalCompliance: 'Personal compliance',
    atRiskPeople: 'Team members At Risk',
    nonCompliantPeople: 'Team members Non-Compliant',
    teamCompliance: 'Team compliance',
    overdueTrainings: 'Overdue trainings by course',
    dueBy: (dueBy) => `Open obligations due by ${dueBy}`,
    ranking: 'Overdue obligations of your direct reports',
    unresolved: 'Unresolved identities',
    paidCompleted: 'Paid requests for completed courses',
    businessUnits: 'Compliance rate by business unit',
    unitPeople: (unit) => `People of ${unit}`,
    units: 'Business units with active people',
    financePending: 'Requests pending at Finance',
    financeApproved: 'Requests approved by Finance',
    requestsAtTraining: 'Requests waiting for Training',
    requestsByBu: 'Requests per business unit',
    ifcamSync: 'Last IFCAM synchronization',
    ifcamChanges: 'Sample of IFCAM changes',
  },
};
