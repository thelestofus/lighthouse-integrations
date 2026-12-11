const OBLIGATION_COLUMNS =
  'id, person_id, person_name, course_id, course_title, deadline::text as deadline, state, version, source_ref';
const REQUEST_COLUMNS =
  'id, person_name, course_title, stage, status, cost_eur, already_completed, version, source_ref';

function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export const queries = {
  dueSoonOrOverdue: `select ${OBLIGATION_COLUMNS} from analytics.obligations where state in ('OVERDUE', 'DUE_SOON') order by deadline, id`,
  dueBy: (dueBy: string) =>
    `select ${OBLIGATION_COLUMNS} from analytics.obligations where state <> 'COMPLETED' and deadline <= ${literal(dueBy)}::date order by person_name, deadline, id`,
  complianceByBu:
    'select id, bu, compliance_rate::text as compliance_rate, compliant, total, source_ref from analytics.compliance_by_bu order by bu',
  unresolvedIdentities:
    "select id, source, reference, detected_on::text as detected_on, source_ref from analytics.identity_issues where status = 'UNRESOLVED' order by detected_on, id",
  paidForCompleted: `select ${REQUEST_COLUMNS} from analytics.paid_requests where already_completed order by id`,
  pendingFinance: `select ${REQUEST_COLUMNS} from analytics.paid_requests where stage = 'FINANCE' and status = 'PENDING' order by id`,
  pendingRecommendations:
    "select id, course_id, course_title, recommended_by, version, source_ref from analytics.recommendations where state = 'PENDING' order by id",
  certification: (id: string) =>
    `select id, person_name, name, status, evidence_count, expires_on::text as expires_on, version, source_ref from analytics.certifications where id::text = ${literal(id)}`,
  paidRequest: (id: string) =>
    `select ${REQUEST_COLUMNS} from analytics.paid_requests where id::text = ${literal(id)}`,
  dataFreshness: 'select min(as_of) as data_as_of from analytics.data_freshness',
};
