import type { DecisionStage } from '../investigation.types.js';

const OBLIGATION_COLUMNS =
  'id, person_id, person_name, course_id, course_title, deadline::text as deadline, state, version, source_ref';
const PENDING_COLUMNS =
  'id, course_title, deadline::text as deadline, state, compliance_status, source_ref';
const PEOPLE_BY_STATE_COLUMNS =
  "p.id, p.display_name as person_name, count(o.id) as obligations, min(o.deadline)::text as earliest_deadline, 'compliance:person:' || p.id as source_ref";
const REQUEST_COLUMNS =
  'id, person_name, course_title, stage, state, cost_eur, already_completed, version, source_ref';

const REQUEST_LIST_COLUMNS =
  'id, person_name, course_title, cost_eur, paid, request_date::text as request_date, source_ref';
const LIST_LIMIT = 20;
const TOTALS = 'count(*) as total, coalesce(sum(cost_eur), 0) as total_eur, coalesce(sum(case when paid then 1 else 0 end), 0) as paid';

function requestsWhere(condition: string): { totals: string; list: string } {
  return {
    totals: `select ${TOTALS} from analytics.training_requests where ${condition}`,
    list: `select ${REQUEST_LIST_COLUMNS} from analytics.training_requests where ${condition} order by request_date, id limit ${LIST_LIMIT}`,
  };
}

function peopleInState(personState: string, obligationState: string): string {
  return `select ${PEOPLE_BY_STATE_COLUMNS} from analytics.people p left join analytics.obligations o on o.person_id = p.person_id and o.state = ${literal(obligationState)} where p.state = ${literal(personState)} group by p.id, p.display_name order by min(o.deadline), p.display_name, p.id`;
}

const ACCENTS: readonly (readonly [string, string])[] = [
  ['á', 'a'], ['à', 'a'], ['â', 'a'], ['ã', 'a'], ['ä', 'a'], ['é', 'e'], ['è', 'e'], ['ê', 'e'], ['ë', 'e'], ['í', 'i'], ['ì', 'i'],
  ['î', 'i'], ['ï', 'i'], ['ó', 'o'], ['ò', 'o'], ['ô', 'o'], ['õ', 'o'], ['ö', 'o'], ['ú', 'u'], ['ù', 'u'], ['û', 'u'], ['ü', 'u'],
  ['ç', 'c'], ['ñ', 'n'],
];
const PLAIN_NAME = ACCENTS.reduce((expression, [accented, plain]) => `replace(${expression}, ${literal(accented)}, ${literal(plain)})`, 'lower(display_name)');
const PERSON_MATCH_LIMIT = 6;

function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export const queries = {
  peopleByName: (plainName: string) =>
    `select id, person_id, display_name, source_ref from analytics.people where ${PLAIN_NAME} like ${literal(`%${plainName}%`)} order by display_name, id limit ${PERSON_MATCH_LIMIT}`,
  dueSoonOrOverdue: `select ${OBLIGATION_COLUMNS} from analytics.obligations where state in ('OVERDUE', 'DUE_SOON') order by deadline, id`,
  calculationRun: 'select id, reference_date::text as reference_date from analytics.compliance_run',
  pendingObligations: `select ${PENDING_COLUMNS} from analytics.obligations where state <> 'COMPLETED' order by deadline, id`,
  recommendations:
    'select id, course_title, recommended_by, assigned_date::text as assigned_date, state, source_ref from analytics.recommendations order by assigned_date, id',
  personalCompliance:
    'select id, state, counts_as_compliant, obligations, compliant, at_risk, non_compliant, completed, obligation_compliant, obligation_rate::text as obligation_rate, reference_date::text as reference_date, source_ref from analytics.personal_compliance',
  teamCompliance:
    'select id, reference_date::text as reference_date, people, compliant_people, at_risk_people, non_compliant_people, employee_compliant, employee_total, employee_rate::text as employee_rate, obligations, compliant_obligations, at_risk_obligations, non_compliant_obligations, obligation_compliant, obligation_rate::text as obligation_rate, source_ref from analytics.team_compliance',
  atRiskPeople: peopleInState('AT_RISK', 'DUE_SOON'),
  nonCompliantPeople: peopleInState('NON_COMPLIANT', 'OVERDUE'),
  overdueTrainings: `select id, course_title, overdue_obligations, people, earliest_deadline::text as earliest_deadline, source_ref from analytics.overdue_trainings order by overdue_obligations desc, course_id limit ${LIST_LIMIT}`,
  overdueTrainingTotals:
    "select count(*) as obligations, count(distinct o.person_id) as people, count(distinct o.course_id) as courses from analytics.obligations o join analytics.people p on p.person_id = o.person_id where p.active and o.state = 'OVERDUE'",
  dueBy: (dueBy: string) =>
    `select ${OBLIGATION_COLUMNS} from analytics.obligations where state <> 'COMPLETED' and deadline <= ${literal(dueBy)}::date order by person_name, deadline, id`,
  overdueRanking:
    "select person_id as id, person_name, count(*) as overdue, min(deadline)::text as earliest_deadline, 'compliance:person:' || person_id as source_ref from analytics.obligations where state = 'OVERDUE' group by person_id, person_name order by count(*) desc, min(deadline), person_name, person_id",
  businessUnitCompliance:
    'select id, bu, employee_compliant, employee_total, employee_rate::text as employee_rate, obligation_compliant, obligation_total, obligation_rate::text as obligation_rate, reference_date::text as reference_date, source_ref from analytics.business_unit_compliance order by bu',
  financePending: requestsWhere("stage = 'FINANCE' and state = 'PENDING'"),
  financeApproved: requestsWhere('approved_by_finance'),
  trainingStage: requestsWhere("stage = 'TRAINING' and state = 'PENDING'"),
  requestsByBusinessUnit: `select business_unit as id, business_unit, count(*) as total, sum(case when paid then 1 else 0 end) as paid, 'learning:requests:bu:' || business_unit as source_ref from analytics.training_requests group by business_unit order by count(*) desc, business_unit limit ${LIST_LIMIT}`,
  latestIfcamSync:
    'select id, reference_date::text as reference_date, created_at::text as ran_at, added, removed, modified_records, field_changes, exceptions, quarantined, source_ref from analytics.ifcam_syncs order by created_at desc, id desc limit 1',
  ifcamChanges: (syncId: string) =>
    `select id, change_order, action, field, cause, source_ref from analytics.ifcam_sync_changes where sync_run_id::text = ${literal(syncId)} order by change_order limit 5`,
  unresolvedIdentities:
    'select id, source, reference, detected_on::text as detected_on, source_ref from analytics.identity_issues order by detected_on, id',
  paidForCompleted: `select ${REQUEST_COLUMNS} from analytics.paid_requests_already_completed order by id`,
  pendingRecommendations:
    "select id, course_id, course_title, recommended_by, version, source_ref from analytics.recommendations where state = 'ASSIGNED' order by assigned_date, id",
  certification: (id: string) =>
    `select id, person_name, name, status, evidence_count, has_evidence_file, has_evidence_reference, cost_eur, expires_on::text as expires_on, version, source_ref from analytics.certifications where id::text = ${literal(id)}`,
  paidRequest: (id: string) =>
    `select ${REQUEST_COLUMNS} from analytics.paid_requests where id::text = ${literal(id)}`,
  requestsToDecide: (stage: DecisionStage) =>
    `select id, person_name, course_title, cost_eur, stage, state, version, source_ref from analytics.training_requests where stage = ${literal(stage)} and state = 'PENDING' order by request_date, id limit ${LIST_LIMIT}`,
  dataFreshness: 'select min(as_of) as data_as_of from analytics.data_freshness',
  businessUnitPeopleSummary:
    "select business_unit, count(*) as people, sum(case when state = 'NON_COMPLIANT' then 1 else 0 end) as non_compliant, sum(case when state = 'AT_RISK' then 1 else 0 end) as at_risk, sum(case when state = 'COMPLIANT' then 1 else 0 end) as compliant, max(reference_date)::text as reference_date from analytics.business_unit_people group by business_unit order by business_unit",
  businessUnitPeople: (businessUnit: string, state: string | undefined) =>
    `select id, display_name, job_title, state, non_compliant, at_risk, source_ref from analytics.business_unit_people where business_unit = ${literal(businessUnit)}${state === undefined ? '' : ` and state = ${literal(state)}`} order by case state when 'NON_COMPLIANT' then 0 when 'AT_RISK' then 1 when 'UNRESOLVED' then 2 when 'COMPLIANT' then 3 else 4 end, non_compliant desc, at_risk desc, display_name nulls last, id limit ${LIST_LIMIT}`,
};
