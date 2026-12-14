import type { Role } from '../platform/auth/user-context.js';
import { decisionStageOf } from './decision-stage.js';
import { queries } from './deterministic/queries.js';
import type { DecisionStage, PreviewQuery } from './investigation.types.js';
import { MAX_TABLE_ROWS } from './prompts/prompt-builder.js';

export const OBLIGATIONS: PreviewQuery = {
  view: 'obligations',
  scope: 'My incomplete mandatory training (OVERDUE, DUE_SOON and OPEN), earliest deadline first.',
  sql: `select id, course_id, course_title, duration_hours, deadline::text as deadline, state, source_ref
    from analytics.obligations where state <> 'COMPLETED' order by deadline, id`,
  limit: MAX_TABLE_ROWS,
};

export const TEAM: PreviewQuery = {
  view: 'people',
  scope: 'Direct reports with OVERDUE obligations, ranked by count, earliest deadline first for ties.',
  sql: `select p.id, p.display_name, p.state, p.source_ref, count(o.id) as overdue, min(o.deadline)::text as earliest_deadline
    from analytics.people p join analytics.obligations o on o.person_id = p.id
    where o.state = 'OVERDUE'
    group by p.id, p.display_name, p.state, p.source_ref
    order by count(o.id) desc, min(o.deadline), p.display_name, p.id`,
  limit: MAX_TABLE_ROWS,
};

export const UNITS: PreviewQuery = {
  view: 'business_unit_compliance',
  scope: 'Official rates by unit for the selected run. Employee and obligation rates have different denominators.',
  sql: queries.businessUnitCompliance,
  limit: 24,
};

export const TEAM_COMPLIANCE: PreviewQuery = {
  view: 'team_compliance',
  scope: 'Official rates and counts for my direct reports. At Risk counts as compliant.',
  sql: queries.teamCompliance,
  limit: 1,
};

export const MY_CERTIFICATIONS: PreviewQuery = {
  view: 'certifications',
  scope: 'My registered certifications, earliest expiry first.',
  sql: `select id, name, status, expires_on::text as expires_on, paid, cost_eur, evidence_count, has_evidence_file, has_evidence_reference, source_ref, count(*) over() as total
    from analytics.certifications order by expires_on, id`,
  limit: MAX_TABLE_ROWS,
};

export const CERTIFICATIONS: PreviewQuery = {
  view: 'certifications',
  scope: 'PENDING_VALIDATION only, earliest expiry first. Predicted status if validated, not a validation decision.',
  sql: `select id, name, person_name, status, expires_on::text as expires_on, paid, cost_eur, evidence_count, has_evidence_file, has_evidence_reference,
      compliance_once_validated, source_ref, count(*) over() as total
    from analytics.certifications where status = 'PENDING_VALIDATION' order by expires_on, id`,
  limit: MAX_TABLE_ROWS,
};

export function pendingRequests(stage: DecisionStage): PreviewQuery {
  return {
    view: 'training_requests',
    scope: `PENDING at ${stage}, oldest first. Totals and paid completion count cover this entire queue.`,
    sql: `select r.id, r.source_ref, r.person_name, r.course_title, r.business_unit, r.cost_eur,
      r.request_date::text as request_date, c.id is not null as paid_already_completed,
      count(*) over() as total, sum(r.cost_eur) over() as total_eur, sum(case when r.paid then 1 else 0 end) over() as paid_count,
      sum(case when c.id is not null then 1 else 0 end) over() as paid_already_completed_count
      from analytics.training_requests r left join analytics.paid_requests_already_completed c on c.id = r.id
      where r.stage = '${stage}' and r.state = 'PENDING' order by r.request_date, r.id`,
    limit: MAX_TABLE_ROWS,
  };
}

export function namedReads(role: Role): ReadonlyMap<string, PreviewQuery> {
  const reads = new Map<string, PreviewQuery>();
  const stage = decisionStageOf(role);
  if (stage) reads.set('@pending_requests', pendingRequests(stage));
  if (role === 'training') {
    reads.set('@pending_certifications', CERTIFICATIONS);
    reads.set('@unit_compliance', UNITS);
  }
  if (role === 'manager') {
    reads.set('@team_overdue', TEAM);
    reads.set('@team_compliance', TEAM_COMPLIANCE);
  }
  if (role === 'employee') {
    reads.set('@my_obligations', OBLIGATIONS);
    reads.set('@my_certifications', MY_CERTIFICATIONS);
  }
  return reads;
}
