create schema if not exists analytics;
create schema if not exists analytics_scope;

create or replace view analytics_scope.caller with (security_barrier = true) as
select p.id as person_id
from compliance.person p
where p.email_key = lower(current_setting('lighthouse.person_email', true));

create or replace view analytics_scope.selected_scenario with (security_barrier = true) as
select case
         when current_setting('lighthouse.role', true) = 'training'
              and coalesce(current_setting('lighthouse.scenario_id', true), '') <> ''
           then current_setting('lighthouse.scenario_id', true)::uuid
         else '00000000-0000-0000-0000-000000000001'::uuid
       end as scenario_id;

create or replace view analytics_scope.scenario_run with (security_barrier = true) as
select s.current_run_id as run_id
from compliance.scenario s
where s.id = (select ss.scenario_id from analytics_scope.selected_scenario ss)
  and s.current_run_id is not null;

create or replace view analytics_scope.visible_people with (security_barrier = true) as
select pr.person_id
from compliance.person_result pr
join analytics_scope.scenario_run b on b.run_id = pr.run_id
where case current_setting('lighthouse.role', true)
        when 'training' then true
        when 'employee' then pr.person_id in (select c.person_id from analytics_scope.caller c)
        when 'manager' then pr.active and pr.manager_person_id in (select c.person_id from analytics_scope.caller c)
        else false
      end;

create or replace view analytics_scope.person_names with (security_barrier = true) as
select p.id as person_id,
       coalesce(hr.record_values::jsonb ->> 'Full Name', hr.record_values::jsonb ->> 'Short Name') as display_name
from compliance.person p
left join compliance.source_record hr
  on hr.dataset_type = 'HR_EMPLOYEES' and hr.natural_key = p.email_key;

create or replace view analytics_scope.course_titles with (security_barrier = true) as
select cat.natural_key as course_id,
       cat.record_values::jsonb ->> 'Title' as title
from compliance.source_record cat
where cat.dataset_type = 'TRAINING_CATALOGUE';

create or replace view analytics_scope.completions with (security_barrier = true) as
select o.person_id, o.course_id
from compliance.obligation_result o
join analytics_scope.scenario_run b on b.run_id = o.run_id
where o.training_status = 'COMPLETED'
  and o.evidence_date <= current_date
union
select ai.person_id, c.course_id
from compliance.learning_activity la
join compliance.activity_identity ai on ai.activity_id = la.id
join analytics_scope.scenario_run b on b.run_id = ai.run_id
join learning.course c on c.provider_content_id = la.content_id
where ai.status = 'RESOLVED'
  and la.completed
  and coalesce(la.completed_on, la.activity_date) <= current_date;

create or replace view analytics.people with (security_barrier = true) as
select pr.person_id as id,
       pr.person_id,
       n.display_name,
       pr.active,
       pr.category,
       pr.primary_bu,
       pr.manager_person_id,
       pr.state,
       'compliance:person:' || pr.person_id as source_ref
from compliance.person_result pr
join analytics_scope.scenario_run b on b.run_id = pr.run_id
join analytics_scope.visible_people v on v.person_id = pr.person_id
left join analytics_scope.person_names n on n.person_id = pr.person_id;

create or replace view analytics.obligations with (security_barrier = true) as
select o.id,
       o.person_id,
       n.display_name as person_name,
       o.course_id,
       coalesce(t.title, o.course_id) as course_title,
       o.kind,
       o.deadline,
       o.deadline_source,
       o.training_status,
       o.compliance_status,
       case
         when o.training_status = 'COMPLETED' then 'COMPLETED'
         when o.compliance_status = 'NON_COMPLIANT' then 'OVERDUE'
         when o.compliance_status = 'AT_RISK' then 'DUE_SOON'
         else 'OPEN'
       end as state,
       o.evidence_date,
       o.completed_late,
       extract(epoch from r.finished_at)::bigint as version,
       'compliance:obligation:' || o.id
         || coalesce(':evidence:' || f.original_name || ':' || la.last_row_number, '') as source_ref,
       course.duration_hours
from compliance.obligation_result o
join analytics_scope.scenario_run b on b.run_id = o.run_id
join compliance.calculation_run r on r.id = o.run_id
join analytics_scope.visible_people v on v.person_id = o.person_id
left join analytics_scope.person_names n on n.person_id = o.person_id
left join analytics_scope.course_titles t on t.course_id = o.course_id
left join learning.course course on course.course_id = o.course_id
left join compliance.learning_activity la on la.id = o.evidence_activity_id
left join compliance.import_file f on f.id = la.last_file_id;

create or replace view analytics.activities with (security_barrier = true) as
select la.id,
       ai.person_id,
       n.display_name as person_name,
       la.provider,
       la.content_id,
       la.content_name,
       la.content_type,
       la.completed,
       la.completed_on,
       coalesce(la.observed_hours, la.estimated_hours) as hours,
       la.activity_date,
       f.original_name as file_name,
       la.last_row_number as row_number,
       'compliance:activity:' || la.id || ':' || f.original_name || ':' || la.last_row_number as source_ref
from compliance.activity_identity ai
join analytics_scope.scenario_run b on b.run_id = ai.run_id
join analytics_scope.visible_people v on v.person_id = ai.person_id
join compliance.learning_activity la on la.id = ai.activity_id
join compliance.import_file f on f.id = la.last_file_id
left join analytics_scope.person_names n on n.person_id = ai.person_id
where ai.status = 'RESOLVED';

create or replace view analytics.compliance_by_bu with (security_barrier = true) as
select r.id,
       r.scope_key as bu,
       k.value as compliance_rate,
       r.numerator as compliant,
       r.denominator as total,
       'compliance:rate:' || r.id as source_ref
from compliance.rate_result r
join analytics_scope.scenario_run b on b.run_id = r.run_id
left join compliance.kpi_result k
  on k.run_id = r.run_id and k.kpi = 'COMPLIANCE_RATE' and k.scope_type = 'BU' and k.scope_key = r.scope_key
where r.rate = 'OBLIGATION'
  and r.scope_type = 'BU'
  and current_setting('lighthouse.role', true) = 'training';

create or replace view analytics.kpis with (security_barrier = true) as
select k.id,
       k.kpi,
       k.scope_type,
       k.scope_key,
       k.value,
       k.detail,
       'compliance:kpi:' || k.id as source_ref
from compliance.kpi_result k
join analytics_scope.scenario_run b on b.run_id = k.run_id
where current_setting('lighthouse.role', true) = 'training';

create or replace view analytics.identity_issues with (security_barrier = true) as
select ai.id,
       la.provider as source,
       ai.status,
       f.original_name as file_name,
       la.last_row_number as row_number,
       f.original_name || ' row ' || la.last_row_number as reference,
       la.created_at::date as detected_on,
       'compliance:identity:' || ai.id as source_ref
from compliance.activity_identity ai
join analytics_scope.scenario_run b on b.run_id = ai.run_id
join compliance.learning_activity la on la.id = ai.activity_id
join compliance.import_file f on f.id = la.last_file_id
where ai.status in ('UNRESOLVED', 'CONFLICT')
  and current_setting('lighthouse.role', true) = 'training';

create or replace view analytics.paid_requests with (security_barrier = true) as
select tr.request_id as id,
       tr.requester_person_id,
       n.display_name as person_name,
       tr.course_id,
       coalesce(c.title, rc.name) as course_title,
       tr.cost_eur,
       tr.state,
       tr.stage,
       tr.request_date,
       (select string_agg(d.stage || ':' || d.decision, ', ' order by d.sequence)
          from learning.approval_decision d
         where d.request_id = tr.request_id) as decisions,
       exists (select 1
                 from analytics_scope.completions x
                where x.person_id = tr.requester_person_id and x.course_id = tr.course_id) as already_completed,
       tr.version,
       'learning:request:' || tr.request_id as source_ref,
       tr.certification_id,
       rc.name as certification_name
from learning.training_request tr
left join learning.course c on c.course_id = tr.course_id
left join learning.certification rc on rc.certification_id = tr.certification_id
left join analytics_scope.person_names n on n.person_id = tr.requester_person_id
where tr.cost_eur > 0
  and case current_setting('lighthouse.role', true)
        when 'training' then true
        when 'employee' then tr.requester_person_id in (select ca.person_id from analytics_scope.caller ca)
        when 'manager' then tr.requester_person_id in (select vp.person_id from analytics_scope.visible_people vp)
        when 'finance' then tr.stage = 'FINANCE'
          or exists (select 1
                       from learning.approval_decision fd
                      where fd.request_id = tr.request_id and fd.stage = 'FINANCE')
        else false
      end;

create or replace view analytics.paid_requests_already_completed with (security_barrier = true) as
select pr.*
from analytics.paid_requests pr
where pr.already_completed;

create or replace view analytics.certifications with (security_barrier = true) as
select ce.certification_id as id,
       ce.person_id,
       n.display_name as person_name,
       ce.name,
       ce.state as status,
       case when ce.evidence_reference is not null or ce.evidence_object_key is not null then 1 else 0 end as evidence_count,
       ce.expiration_date as expires_on,
       ce.version,
       'learning:certification:' || ce.certification_id as source_ref,
       ce.role_relevant,
       case
         when not ce.role_relevant then 'NOT_COUNTED'
         when ce.expiration_date < current_date then 'NON_COMPLIANT'
         when ce.expiration_date <= current_date + 60 then 'AT_RISK'
         else 'COMPLIANT'
       end as compliance_once_validated,
       ce.paid,
       ce.cost_eur,
       ce.issuer,
       ce.obtained_date as obtained_on,
       ce.evidence_object_key is not null as has_evidence_file,
       ce.evidence_reference is not null as has_evidence_reference
from learning.certification ce
left join analytics_scope.person_names n on n.person_id = ce.person_id
where case current_setting('lighthouse.role', true)
        when 'training' then true
        when 'employee' then ce.person_id in (select ca.person_id from analytics_scope.caller ca)
        else false
      end;

create or replace view analytics.recommendations with (security_barrier = true) as
select a.assignment_id as id,
       a.person_id,
       n.display_name as person_name,
       a.course_id,
       c.title as course_title,
       rn.display_name as recommended_by,
       a.assigned_date,
       a.state,
       a.version,
       'learning:assignment:' || a.assignment_id as source_ref
from learning.assignment a
join learning.course c on c.course_id = a.course_id
left join analytics_scope.person_names n on n.person_id = a.person_id
left join analytics_scope.person_names rn on rn.person_id = a.assigned_by_person_id
where a.type = 'RECOMMENDED'
  and case current_setting('lighthouse.role', true)
        when 'training' then true
        when 'employee' then a.person_id in (select ca.person_id from analytics_scope.caller ca)
        when 'manager' then a.person_id in (select vp.person_id from analytics_scope.visible_people vp)
        else false
      end;

create or replace view analytics.data_freshness with (security_barrier = true) as
select f.source as id,
       f.source,
       f.as_of,
       'freshness:' || f.source as source_ref
from (
  select 'compliance_import' as source, max(ib.finished_at) as as_of
  from compliance.import_batch ib
  where ib.status = 'COMPLETED'
  union all
  select 'compliance_calculation', max(r.finished_at)
  from compliance.calculation_run r
  where r.scenario_id = (select ss.scenario_id from analytics_scope.selected_scenario ss) and r.status = 'COMPLETED'
  union all
  select 'learning',
         greatest(
           (select max(tr.updated_at) from learning.training_request tr),
           (select max(ce.updated_at) from learning.certification ce))
) f;

comment on view analytics.people is 'People in the caller scope with their latest compliance state. Employees see themselves, managers their active direct reports, Training everyone, Finance nobody.';
comment on column analytics.people.id is 'Evidence id, same as person_id.';
comment on column analytics.people.person_id is 'Opaque person identifier shared with the obligations, activities and paid_requests views.';
comment on column analytics.people.display_name is 'Display name from the HR record; null when the person has no HR record.';
comment on column analytics.people.active is 'True when the person is active in the HR record.';
comment on column analytics.people.category is 'Employee category used by the compliance calculation.';
comment on column analytics.people.primary_bu is 'Primary business unit of the person.';
comment on column analytics.people.manager_person_id is 'person_id of the direct manager in the selected scenario run, if any.';
comment on column analytics.people.state is 'Compliance state of the person: COMPLIANT, AT_RISK, NON_COMPLIANT, UNRESOLVED or NOT_APPLICABLE.';
comment on column analytics.people.source_ref is 'Provenance reference of the row.';

comment on view analytics.obligations is 'Mandatory training obligations of the selected scenario calculation run (baseline by default) for the people in the caller scope, with the evidence that closes them.';
comment on column analytics.obligations.id is 'Obligation result id used as evidence id.';
comment on column analytics.obligations.person_id is 'Person who owns the obligation; joins to people.person_id.';
comment on column analytics.obligations.person_name is 'Display name of the person from the HR record.';
comment on column analytics.obligations.course_id is 'Course identifier of the obligation.';
comment on column analytics.obligations.duration_hours is 'Expected duration of the course in hours from the Lighthouse catalogue; null when the catalogue has no duration.';
comment on column analytics.obligations.course_title is 'Course title from the training catalogue, or the course id when the catalogue has no title.';
comment on column analytics.obligations.kind is 'Kind of obligation, for example PIFOR.';
comment on column analytics.obligations.deadline is 'Date by which the course must be completed.';
comment on column analytics.obligations.deadline_source is 'Rule that produced the deadline.';
comment on column analytics.obligations.training_status is 'Training progress: NOT_STARTED, IN_PROGRESS, NOT_COMPLETED or COMPLETED.';
comment on column analytics.obligations.compliance_status is 'Official compliance status: COMPLIANT, AT_RISK or NON_COMPLIANT.';
comment on column analytics.obligations.state is 'Derived state for questions: COMPLETED, OVERDUE (Non-Compliant), DUE_SOON (At Risk, inside the warning window) or OPEN (not completed and still outside the warning window, so Compliant for now). The next deadline of a person is the earliest deadline among DUE_SOON and OPEN rows, so it can lie outside the warning window.';
comment on column analytics.obligations.evidence_date is 'Date of the completion evidence, null when there is none.';
comment on column analytics.obligations.completed_late is 'True when the course was completed after the deadline.';
comment on column analytics.obligations.version is 'Version of the selected scenario run that produced the row, as epoch seconds.';
comment on column analytics.obligations.source_ref is 'Obligation result id plus, when evidence exists, the activity file name and row.';

comment on view analytics.activities is 'Learning activities resolved to a person in the selected scenario run (baseline by default), for the people in the caller scope.';
comment on column analytics.activities.id is 'Activity id used as evidence id.';
comment on column analytics.activities.person_id is 'Person the activity was resolved to; joins to people.person_id.';
comment on column analytics.activities.person_name is 'Display name of the person from the HR record.';
comment on column analytics.activities.provider is 'Learning provider that reported the activity.';
comment on column analytics.activities.content_id is 'Provider content identifier.';
comment on column analytics.activities.content_name is 'Provider content name.';
comment on column analytics.activities.content_type is 'Provider content type.';
comment on column analytics.activities.completed is 'True when the provider reports the content as completed.';
comment on column analytics.activities.completed_on is 'Completion date reported by the provider.';
comment on column analytics.activities.hours is 'Observed hours, or estimated hours when none were observed.';
comment on column analytics.activities.activity_date is 'Date of the activity in the provider file.';
comment on column analytics.activities.file_name is 'Name of the imported file the activity came from.';
comment on column analytics.activities.row_number is 'Row of the activity in the imported file.';
comment on column analytics.activities.source_ref is 'Activity id with the import file name and row.';

comment on view analytics.compliance_by_bu is 'Official obligation compliance rate per business unit from the selected scenario run (baseline by default). Visible to Training only.';
comment on column analytics.compliance_by_bu.id is 'Rate result id used as evidence id.';
comment on column analytics.compliance_by_bu.bu is 'Business unit name.';
comment on column analytics.compliance_by_bu.compliance_rate is 'Official compliance percentage as stored by the calculation; quote it, do not recompute it.';
comment on column analytics.compliance_by_bu.compliant is 'Number of compliant obligations.';
comment on column analytics.compliance_by_bu.total is 'Number of obligations considered.';
comment on column analytics.compliance_by_bu.source_ref is 'Provenance reference of the rate result.';

comment on view analytics.kpis is 'Official indicators of the selected scenario run (baseline by default) per scope. Visible to Training only.';
comment on column analytics.kpis.id is 'KPI result id used as evidence id.';
comment on column analytics.kpis.kpi is 'Indicator name, for example COMPLIANCE_RATE or TOTAL_TRAINING_HOURS.';
comment on column analytics.kpis.scope_type is 'Scope type: COMPANY, BU, CATEGORY or COURSE.';
comment on column analytics.kpis.scope_key is 'Scope value such as a business unit name or ALL.';
comment on column analytics.kpis.value is 'Indicator value, null when not available.';
comment on column analytics.kpis.detail is 'JSON text with the numerator, denominator or reason behind the value.';
comment on column analytics.kpis.source_ref is 'Provenance reference of the KPI result.';

comment on view analytics.identity_issues is 'Learning activities whose person could not be resolved or conflicted. Visible to Training only, without emails.';
comment on column analytics.identity_issues.id is 'Activity identity id used as evidence id.';
comment on column analytics.identity_issues.source is 'Learning provider that reported the activity.';
comment on column analytics.identity_issues.status is 'UNRESOLVED when no person matched, CONFLICT when several matched.';
comment on column analytics.identity_issues.file_name is 'Name of the imported file with the activity.';
comment on column analytics.identity_issues.row_number is 'Row of the activity in the imported file.';
comment on column analytics.identity_issues.reference is 'File name and row identifying the activity.';
comment on column analytics.identity_issues.detected_on is 'Date the activity was first imported.';
comment on column analytics.identity_issues.source_ref is 'Provenance reference of the identity record.';

comment on view analytics.paid_requests is 'Training requests with a cost above zero. Employees see their own, managers their direct reports, Training all, Finance only those that reached the finance stage.';
comment on column analytics.paid_requests.id is 'Request id used as evidence id.';
comment on column analytics.paid_requests.requester_person_id is 'Person who asked for the course; joins to people.person_id when visible.';
comment on column analytics.paid_requests.person_name is 'Display name of the requester from the HR record.';
comment on column analytics.paid_requests.course_id is 'Requested course identifier; null for a certification request.';
comment on column analytics.paid_requests.course_title is 'Requested course title, or the certification name for a certification request.';
comment on column analytics.paid_requests.cost_eur is 'Cost of the course in euros.';
comment on column analytics.paid_requests.state is 'Request state: PENDING, APPROVED, REJECTED or IMPLEMENTED.';
comment on column analytics.paid_requests.stage is 'Approval stage the request is waiting at: MANAGER, TRAINING or FINANCE; null when finished.';
comment on column analytics.paid_requests.request_date is 'Date the request was made.';
comment on column analytics.paid_requests.decisions is 'Decisions so far as stage:decision pairs in order.';
comment on column analytics.paid_requests.already_completed is 'True when the requester already has completion evidence for the course.';
comment on column analytics.paid_requests.version is 'Request version for optimistic concurrency.';
comment on column analytics.paid_requests.source_ref is 'Provenance reference of the request.';
comment on column analytics.paid_requests.certification_id is 'Requested certification identifier; null for a course request.';
comment on column analytics.paid_requests.certification_name is 'Name of the requested certification; null for a course request.';

comment on view analytics.paid_requests_already_completed is 'Paid requests, in the same scope as paid_requests, whose requester already completed the requested course.';
comment on column analytics.paid_requests_already_completed.id is 'Request id used as evidence id.';
comment on column analytics.paid_requests_already_completed.requester_person_id is 'Person who asked for the course.';
comment on column analytics.paid_requests_already_completed.person_name is 'Display name of the requester from the HR record.';
comment on column analytics.paid_requests_already_completed.course_id is 'Requested course identifier.';
comment on column analytics.paid_requests_already_completed.course_title is 'Requested course title.';
comment on column analytics.paid_requests_already_completed.cost_eur is 'Cost of the course in euros.';
comment on column analytics.paid_requests_already_completed.state is 'Request state: PENDING, APPROVED, REJECTED or IMPLEMENTED.';
comment on column analytics.paid_requests_already_completed.stage is 'Approval stage the request is waiting at; null when finished.';
comment on column analytics.paid_requests_already_completed.request_date is 'Date the request was made.';
comment on column analytics.paid_requests_already_completed.decisions is 'Decisions so far as stage:decision pairs in order.';
comment on column analytics.paid_requests_already_completed.already_completed is 'Always true in this view.';
comment on column analytics.paid_requests_already_completed.version is 'Request version for optimistic concurrency.';
comment on column analytics.paid_requests_already_completed.source_ref is 'Provenance reference of the request.';
comment on column analytics.paid_requests_already_completed.certification_id is 'Requested certification identifier; null for a course request.';
comment on column analytics.paid_requests_already_completed.certification_name is 'Name of the requested certification; null for a course request.';

comment on view analytics.certifications is 'Certifications registered in Learning. Employees see their own, Training all, Finance and managers none.';
comment on column analytics.certifications.id is 'Certification id used as evidence id.';
comment on column analytics.certifications.person_id is 'Person who holds the certification.';
comment on column analytics.certifications.person_name is 'Display name of the holder from the HR record.';
comment on column analytics.certifications.name is 'Certification name.';
comment on column analytics.certifications.status is 'Validation state: PENDING_VALIDATION, VALIDATED, REJECTED or EXPIRED.';
comment on column analytics.certifications.evidence_count is 'One if a file or a reference exists. Check has_evidence_file before reading a document.';
comment on column analytics.certifications.paid is 'Paid flag registered directly on the certification.';
comment on column analytics.certifications.cost_eur is 'Registered certification cost in EUR. Filter cost_eur > 0 for certifications with a cost, even without a training request.';
comment on column analytics.certifications.issuer is 'Registered issuing organisation.';
comment on column analytics.certifications.obtained_on is 'Registered date the qualification was obtained.';
comment on column analytics.certifications.has_evidence_file is 'An uploaded document is recorded. Reading is needed to check its contents.';
comment on column analytics.certifications.has_evidence_reference is 'A reference was supplied. It may have no uploaded document.';
comment on column analytics.certifications.expires_on is 'Expiration date of the certification.';
comment on column analytics.certifications.version is 'Certification version for optimistic concurrency.';
comment on column analytics.certifications.source_ref is 'Provenance reference of the certification.';
comment on column analytics.certifications.role_relevant is 'True when the certification is relevant to the holder''s role. Only role relevant certifications count in compliance.';
comment on column analytics.certifications.compliance_once_validated is 'Compliance the certification gives once validated, as the certification queue shows it: NOT_COUNTED when it is not role relevant, otherwise NON_COMPLIANT when expired, AT_RISK when it expires within 60 days, COMPLIANT after that. For VALIDATED it is the current compliance. "At Risk once validated" means status PENDING_VALIDATION and this column AT_RISK.';

comment on view analytics.recommendations is 'Recommended courses assigned in Learning. Employees see their own, managers their direct reports, Training all, Finance none.';
comment on column analytics.recommendations.id is 'Assignment id used as evidence id.';
comment on column analytics.recommendations.person_id is 'Person who received the recommendation.';
comment on column analytics.recommendations.person_name is 'Display name of the recipient from the HR record.';
comment on column analytics.recommendations.course_id is 'Recommended course id.';
comment on column analytics.recommendations.course_title is 'Recommended course title.';
comment on column analytics.recommendations.recommended_by is 'Display name of the person who recommended the course.';
comment on column analytics.recommendations.assigned_date is 'Date the recommendation was made.';
comment on column analytics.recommendations.state is 'Assignment state: ASSIGNED (pending), ACCEPTED or DECLINED.';
comment on column analytics.recommendations.version is 'Assignment version for optimistic concurrency.';
comment on column analytics.recommendations.source_ref is 'Provenance reference of the assignment.';

comment on view analytics.data_freshness is 'Date of the most recent data per source; quote it as the data date of every answer.';
comment on column analytics.data_freshness.id is 'Source name used as evidence id.';
comment on column analytics.data_freshness.source is 'compliance_import, compliance_calculation or learning.';
comment on column analytics.data_freshness.as_of is 'Timestamp of the latest completed import, calculation or learning update.';
comment on column analytics.data_freshness.source_ref is 'Provenance reference of the source.';

grant usage on schema analytics to lighthouse_mcp;
grant select on
  analytics.people,
  analytics.obligations,
  analytics.activities,
  analytics.compliance_by_bu,
  analytics.kpis,
  analytics.identity_issues,
  analytics.paid_requests,
  analytics.paid_requests_already_completed,
  analytics.certifications,
  analytics.recommendations,
  analytics.data_freshness
to lighthouse_mcp;
