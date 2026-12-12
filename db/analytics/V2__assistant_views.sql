create or replace view analytics.training_requests with (security_barrier = true) as
select tr.request_id as id,
       tr.requester_person_id,
       n.display_name as person_name,
       coalesce((select case when pr.bu_supported and pr.primary_bu is not null then pr.primary_bu else 'Unknown' end
                   from compliance.person_result pr
                   join analytics_scope.scenario_run b on b.run_id = pr.run_id
                  where pr.person_id = tr.requester_person_id), 'Unknown') as business_unit,
       tr.course_id,
       coalesce(c.title, rc.name) as course_title,
       tr.cost_eur,
       tr.cost_eur > 0 as paid,
       tr.state,
       tr.stage,
       tr.request_date,
       exists (select 1
                 from learning.approval_decision fd
                where fd.request_id = tr.request_id and fd.stage = 'FINANCE' and fd.decision = 'APPROVE') as approved_by_finance,
       tr.version,
       'learning:request:' || tr.request_id as source_ref,
       c.duration_hours,
       tr.certification_id,
       rc.name as certification_name
from learning.training_request tr
left join learning.course c on c.course_id = tr.course_id
left join learning.certification rc on rc.certification_id = tr.certification_id
left join analytics_scope.person_names n on n.person_id = tr.requester_person_id
where case current_setting('lighthouse.role', true)
        when 'training' then true
        when 'employee' then tr.requester_person_id in (select ca.person_id from analytics_scope.caller ca)
        when 'manager' then tr.requester_person_id in (select vp.person_id from analytics_scope.visible_people vp)
        when 'finance' then tr.cost_eur > 0
          and (tr.stage = 'FINANCE'
               or exists (select 1
                            from learning.approval_decision fd
                           where fd.request_id = tr.request_id and fd.stage = 'FINANCE'))
        else false
      end;

create or replace view analytics.business_unit_compliance with (security_barrier = true) as
select u.bucket as id,
       u.bucket as bu,
       u.people,
       coalesce(e.numerator, 0) as employee_compliant,
       coalesce(e.denominator, 0) as employee_total,
       case when coalesce(e.denominator, 0) = 0 then null else round(e.numerator * 100.0 / e.denominator, 2) end as employee_rate,
       coalesce(o.numerator, 0) as obligation_compliant,
       coalesce(o.denominator, 0) as obligation_total,
       case when coalesce(o.denominator, 0) = 0 then null else round(o.numerator * 100.0 / o.denominator, 2) end as obligation_rate,
       r.reference_date,
       coalesce('compliance:rate:' || e.id, 'compliance:bu:' || u.bucket) as source_ref
from (
  select pr.run_id,
         case when pr.bu_supported and pr.primary_bu is not null then pr.primary_bu else 'Unknown' end as bucket,
         count(*) as people
  from compliance.person_result pr
  join analytics_scope.scenario_run b on b.run_id = pr.run_id
  where pr.active
  group by pr.run_id, case when pr.bu_supported and pr.primary_bu is not null then pr.primary_bu else 'Unknown' end
) u
join compliance.calculation_run r on r.id = u.run_id
left join compliance.rate_result e
  on e.run_id = u.run_id and e.rate = 'EMPLOYEE' and e.scope_type = 'BU' and e.scope_key = u.bucket
left join compliance.rate_result o
  on o.run_id = u.run_id and o.rate = 'OBLIGATION' and o.scope_type = 'BU' and o.scope_key = u.bucket
where current_setting('lighthouse.role', true) = 'training';

create or replace view analytics.ifcam_syncs with (security_barrier = true) as
select s.id,
       s.reference_date,
       s.status,
       s.created_at,
       s.kept,
       s.added,
       s.removed,
       s.modified_records,
       s.field_changes,
       s.exceptions,
       s.quarantined,
       'compliance:ifcam-sync:' || s.id as source_ref
from compliance.ifcam_sync_run s
where current_setting('lighthouse.role', true) = 'training';

create or replace view analytics.ifcam_sync_changes with (security_barrier = true) as
select ch.id,
       ch.sync_run_id,
       ch.change_order,
       ch.action,
       ch.field,
       ch.cause,
       'compliance:ifcam-change:' || ch.id as source_ref
from compliance.ifcam_sync_change ch
where current_setting('lighthouse.role', true) = 'training';

comment on view analytics.training_requests is 'All training requests, paid or free, with the requester business unit. Employees see their own, managers their direct reports, Training all, Finance only those that reached the finance stage.';
comment on column analytics.training_requests.id is 'Request id used as evidence id.';
comment on column analytics.training_requests.requester_person_id is 'Person who asked for the course.';
comment on column analytics.training_requests.person_name is 'Display name of the requester from the HR record.';
comment on column analytics.training_requests.business_unit is 'Primary business unit of the requester in the selected scenario run, or Unknown.';
comment on column analytics.training_requests.course_id is 'Requested course identifier; null for a certification request.';
comment on column analytics.training_requests.course_title is 'Requested course title, or the certification name for a certification request.';
comment on column analytics.training_requests.cost_eur is 'Cost of the course in euros; zero for a free request.';
comment on column analytics.training_requests.paid is 'True when the cost is above zero.';
comment on column analytics.training_requests.state is 'Request state: PENDING, APPROVED, REJECTED or IMPLEMENTED.';
comment on column analytics.training_requests.stage is 'Approval stage the request is waiting at: MANAGER, TRAINING or FINANCE; null when finished.';
comment on column analytics.training_requests.request_date is 'Date the request was made.';
comment on column analytics.training_requests.approved_by_finance is 'True when Finance approved the request.';
comment on column analytics.training_requests.version is 'Request version for optimistic concurrency.';
comment on column analytics.training_requests.source_ref is 'Provenance reference of the request.';

comment on view analytics.business_unit_compliance is 'Business unit rows of the Compliance dashboard for the selected scenario run (baseline by default): employee compliance rate (compliant people / people with obligations) and obligation compliance rate (compliant obligations / obligations). A zero total means the rate is not available. Visible to Training only.';
comment on column analytics.business_unit_compliance.id is 'Business unit name used as evidence id.';
comment on column analytics.business_unit_compliance.bu is 'Business unit bucket, Unknown when the unit is not supported.';
comment on column analytics.business_unit_compliance.people is 'Active people in the business unit.';
comment on column analytics.business_unit_compliance.employee_compliant is 'Compliant people among those with obligations.';
comment on column analytics.business_unit_compliance.employee_total is 'People with obligations; zero when none.';
comment on column analytics.business_unit_compliance.employee_rate is 'Employee compliance percentage as shown by the dashboard, null when employee_total is zero.';
comment on column analytics.business_unit_compliance.obligation_compliant is 'Compliant obligations.';
comment on column analytics.business_unit_compliance.obligation_total is 'Obligations considered; zero when none.';
comment on column analytics.business_unit_compliance.obligation_rate is 'Obligation compliance percentage, null when obligation_total is zero.';
comment on column analytics.business_unit_compliance.reference_date is 'Reference date of the selected scenario calculation run.';
comment on column analytics.business_unit_compliance.source_ref is 'Provenance reference of the rate result.';

comment on view analytics.ifcam_syncs is 'IFCAM directory synchronizations with the counts of each change type. Visible to Training only.';
comment on column analytics.ifcam_syncs.id is 'Synchronization id used as evidence id.';
comment on column analytics.ifcam_syncs.reference_date is 'Reference date of the synchronization.';
comment on column analytics.ifcam_syncs.status is 'Synchronization status.';
comment on column analytics.ifcam_syncs.created_at is 'When the synchronization ran.';
comment on column analytics.ifcam_syncs.kept is 'Directory records kept unchanged.';
comment on column analytics.ifcam_syncs.added is 'Directory records added.';
comment on column analytics.ifcam_syncs.removed is 'Directory records removed.';
comment on column analytics.ifcam_syncs.modified_records is 'Directory records modified.';
comment on column analytics.ifcam_syncs.field_changes is 'Individual field changes across modified records.';
comment on column analytics.ifcam_syncs.exceptions is 'Records reported as exceptions.';
comment on column analytics.ifcam_syncs.quarantined is 'Records quarantined.';
comment on column analytics.ifcam_syncs.source_ref is 'Provenance reference of the synchronization.';

comment on view analytics.ifcam_sync_changes is 'Changes of IFCAM synchronizations by type and field, without the personal values. Visible to Training only.';
comment on column analytics.ifcam_sync_changes.id is 'Change id used as evidence id.';
comment on column analytics.ifcam_sync_changes.sync_run_id is 'Synchronization the change belongs to; joins to ifcam_syncs.id.';
comment on column analytics.ifcam_sync_changes.change_order is 'Position of the change in the synchronization.';
comment on column analytics.ifcam_sync_changes.action is 'Change type: Added, Removed or Modified.';
comment on column analytics.ifcam_sync_changes.field is 'Directory field that changed, or the whole record for Added and Removed.';
comment on column analytics.ifcam_sync_changes.cause is 'Cause of the change, such as NEW_JOINER, DEPARTURE, HR_REFRESH or a movement id.';
comment on column analytics.ifcam_sync_changes.source_ref is 'Provenance reference of the change.';

grant select on
  analytics.training_requests,
  analytics.business_unit_compliance,
  analytics.ifcam_syncs,
  analytics.ifcam_sync_changes
to lighthouse_mcp;

comment on column analytics.training_requests.duration_hours is 'Expected duration of the requested course in hours from the Lighthouse catalogue; null when the catalogue has no duration.';
comment on column analytics.training_requests.certification_id is 'Requested certification identifier; null for a course request.';
comment on column analytics.training_requests.certification_name is 'Name of the requested certification; null for a course request.';
