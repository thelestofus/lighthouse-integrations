import type { DecisionStage } from '../investigation.types.js';

const OBLIGATION_COLUMNS =
  'id, person_id, person_name, course_id, course_title, deadline::text as deadline, state, version, source_ref';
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

function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export const queries = {
  dueSoonOrOverdue: `select ${OBLIGATION_COLUMNS} from analytics.obligations where state in ('OVERDUE', 'DUE_SOON') order by deadline, id`,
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
    `select id, person_name, name, status, evidence_count, expires_on::text as expires_on, version, source_ref from analytics.certifications where id::text = ${literal(id)}`,
  paidRequest: (id: string) =>
    `select ${REQUEST_COLUMNS} from analytics.paid_requests where id::text = ${literal(id)}`,
  requestsToDecide: (stage: DecisionStage) =>
    `select id, person_name, course_title, cost_eur, stage, state, version, source_ref from analytics.training_requests where stage = ${literal(stage)} and state = 'PENDING' order by request_date, id limit ${LIST_LIMIT}`,
  dataFreshness: 'select min(as_of) as data_as_of from analytics.data_freshness',
};
