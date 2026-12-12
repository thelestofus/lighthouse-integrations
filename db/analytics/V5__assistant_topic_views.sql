create or replace view analytics.compliance_run with (security_barrier = true) as
select r.id,
       r.reference_date,
       r.finished_at,
       'compliance:run:' || r.id as source_ref
from analytics_scope.scenario_run b
join compliance.calculation_run r on r.id = b.run_id
where current_setting('lighthouse.role', true) in ('employee', 'manager', 'training');

create or replace view analytics.personal_compliance with (security_barrier = true) as
select pr.person_id as id,
       pr.person_id,
       pr.state,
       case
         when pr.state in ('COMPLIANT', 'AT_RISK') then true
         when pr.state = 'NON_COMPLIANT' then false
       end as counts_as_compliant,
       o.obligations,
       o.compliant,
       o.at_risk,
       o.non_compliant,
       o.completed,
       o.obligations - o.non_compliant as obligation_compliant,
       case
         when o.obligations = 0 then null
         else round((o.obligations - o.non_compliant) * 100.0 / o.obligations, 2)
       end as obligation_rate,
       r.reference_date,
       'compliance:person:' || pr.person_id as source_ref
from compliance.person_result pr
join analytics_scope.scenario_run b on b.run_id = pr.run_id
join compliance.calculation_run r on r.id = pr.run_id
join analytics_scope.caller ca on ca.person_id = pr.person_id
cross join lateral (
  select count(*) as obligations,
         count(*) filter (where ob.compliance_status = 'COMPLIANT') as compliant,
         count(*) filter (where ob.compliance_status = 'AT_RISK') as at_risk,
         count(*) filter (where ob.compliance_status = 'NON_COMPLIANT') as non_compliant,
         count(*) filter (where ob.training_status = 'COMPLETED') as completed
  from compliance.obligation_result ob
  where ob.run_id = pr.run_id and ob.person_id = pr.person_id
) o
where current_setting('lighthouse.role', true) = 'employee';

create or replace view analytics.team_compliance with (security_barrier = true) as
select ca.person_id as id,
       r.reference_date,
       p.people,
       p.compliant_people,
       p.at_risk_people,
       p.non_compliant_people,
       p.compliant_people + p.at_risk_people as employee_compliant,
       p.compliant_people + p.at_risk_people + p.non_compliant_people as employee_total,
       case
         when p.compliant_people + p.at_risk_people + p.non_compliant_people = 0 then null
         else round((p.compliant_people + p.at_risk_people) * 100.0 / (p.compliant_people + p.at_risk_people + p.non_compliant_people), 2)
       end as employee_rate,
       o.obligations,
       o.compliant_obligations,
       o.at_risk_obligations,
       o.non_compliant_obligations,
       o.obligations - o.non_compliant_obligations as obligation_compliant,
       case
         when o.obligations = 0 then null
         else round((o.obligations - o.non_compliant_obligations) * 100.0 / o.obligations, 2)
       end as obligation_rate,
       'compliance:team:' || ca.person_id as source_ref
from analytics_scope.caller ca
cross join analytics_scope.scenario_run b
join compliance.calculation_run r on r.id = b.run_id
cross join lateral (
  select count(*) as people,
         count(*) filter (where pr.state = 'COMPLIANT') as compliant_people,
         count(*) filter (where pr.state = 'AT_RISK') as at_risk_people,
         count(*) filter (where pr.state = 'NON_COMPLIANT') as non_compliant_people
  from compliance.person_result pr
  where pr.run_id = b.run_id
    and pr.person_id in (select v.person_id from analytics_scope.visible_people v)
) p
cross join lateral (
  select count(*) as obligations,
         count(*) filter (where ob.compliance_status = 'COMPLIANT') as compliant_obligations,
         count(*) filter (where ob.compliance_status = 'AT_RISK') as at_risk_obligations,
         count(*) filter (where ob.compliance_status = 'NON_COMPLIANT') as non_compliant_obligations
  from compliance.obligation_result ob
  where ob.run_id = b.run_id
    and ob.person_id in (select v.person_id from analytics_scope.visible_people v)
) o
where current_setting('lighthouse.role', true) = 'manager';

create or replace view analytics.overdue_trainings with (security_barrier = true) as
select o.course_id as id,
       o.course_id,
       coalesce(t.title, o.course_id) as course_title,
       count(*) as overdue_obligations,
       count(distinct o.person_id) as people,
       min(o.deadline) as earliest_deadline,
       'compliance:overdue-course:' || o.course_id as source_ref
from compliance.obligation_result o
join analytics_scope.scenario_run b on b.run_id = o.run_id
join compliance.person_result pr on pr.run_id = o.run_id and pr.person_id = o.person_id and pr.active
left join analytics_scope.course_titles t on t.course_id = o.course_id
where o.compliance_status = 'NON_COMPLIANT'
  and current_setting('lighthouse.role', true) = 'training'
group by o.course_id, t.title;

comment on view analytics.compliance_run is 'The calculation run of the selected scenario (baseline by default) that every compliance view reads. No row means there is no calculation to answer from, which is different from an empty result. Visible to employees, managers and Training.';
comment on column analytics.compliance_run.id is 'Calculation run id used as evidence id.';
comment on column analytics.compliance_run.reference_date is 'Reference date of the calculation run; use it as today when judging deadlines.';
comment on column analytics.compliance_run.finished_at is 'When the calculation run finished.';
comment on column analytics.compliance_run.source_ref is 'Provenance reference of the calculation run.';

comment on view analytics.personal_compliance is 'Personal compliance of the person asking, from the selected scenario run (baseline by default): official person state and the counts of their own obligations by compliance status. At Risk counts as compliant in the compliance rate but is reported apart from Non-Compliant. One row for employees, none for other roles.';
comment on column analytics.personal_compliance.id is 'Person id used as evidence id.';
comment on column analytics.personal_compliance.person_id is 'Person asking; joins to people.person_id.';
comment on column analytics.personal_compliance.state is 'Official person state: COMPLIANT, AT_RISK, NON_COMPLIANT, UNRESOLVED or NOT_APPLICABLE.';
comment on column analytics.personal_compliance.counts_as_compliant is 'True for COMPLIANT and AT_RISK, false for NON_COMPLIANT, null when the state is not part of the compliance rate.';
comment on column analytics.personal_compliance.obligations is 'Number of mandatory obligations of the person.';
comment on column analytics.personal_compliance.compliant is 'Obligations with compliance status COMPLIANT.';
comment on column analytics.personal_compliance.at_risk is 'Obligations with compliance status AT_RISK.';
comment on column analytics.personal_compliance.non_compliant is 'Obligations with compliance status NON_COMPLIANT.';
comment on column analytics.personal_compliance.completed is 'Obligations whose training is completed.';
comment on column analytics.personal_compliance.obligation_compliant is 'Obligations that are not non-compliant, the numerator of the obligation rate.';
comment on column analytics.personal_compliance.obligation_rate is 'Obligation compliance percentage of the person as the dashboard shows it, null when the person has no obligations.';
comment on column analytics.personal_compliance.reference_date is 'Reference date of the calculation run.';
comment on column analytics.personal_compliance.source_ref is 'Provenance reference of the person result.';

comment on view analytics.team_compliance is 'Compliance of the active direct reports of the manager asking, from the selected scenario run (baseline by default), with the dashboard formulas: employee rate = (compliant + at risk people) / (compliant + at risk + non-compliant people); obligation rate = (obligations - non-compliant obligations) / obligations. A zero total means the rate is not available. One row for managers, none for other roles; no row also means there is no calculation.';
comment on column analytics.team_compliance.id is 'Manager person id used as evidence id.';
comment on column analytics.team_compliance.reference_date is 'Reference date of the calculation run.';
comment on column analytics.team_compliance.people is 'Active direct reports.';
comment on column analytics.team_compliance.compliant_people is 'Direct reports with state COMPLIANT.';
comment on column analytics.team_compliance.at_risk_people is 'Direct reports with state AT_RISK; they count as compliant in the employee rate.';
comment on column analytics.team_compliance.non_compliant_people is 'Direct reports with state NON_COMPLIANT.';
comment on column analytics.team_compliance.employee_compliant is 'Compliant plus at risk people, the numerator of the employee rate.';
comment on column analytics.team_compliance.employee_total is 'Compliant, at risk and non-compliant people, the denominator of the employee rate.';
comment on column analytics.team_compliance.employee_rate is 'Employee compliance percentage as the dashboard shows it, null when employee_total is zero.';
comment on column analytics.team_compliance.obligations is 'Obligations of the direct reports.';
comment on column analytics.team_compliance.compliant_obligations is 'Obligations with compliance status COMPLIANT.';
comment on column analytics.team_compliance.at_risk_obligations is 'Obligations with compliance status AT_RISK.';
comment on column analytics.team_compliance.non_compliant_obligations is 'Obligations with compliance status NON_COMPLIANT.';
comment on column analytics.team_compliance.obligation_compliant is 'Obligations that are not non-compliant, the numerator of the obligation rate.';
comment on column analytics.team_compliance.obligation_rate is 'Obligation compliance percentage, null when there are no obligations.';
comment on column analytics.team_compliance.source_ref is 'Provenance reference of the team figures.';

comment on view analytics.overdue_trainings is 'Overdue (Non-Compliant) obligations of active people per course, from the selected scenario run (baseline by default). Visible to Training only.';
comment on column analytics.overdue_trainings.id is 'Course id used as evidence id.';
comment on column analytics.overdue_trainings.course_id is 'Course identifier of the overdue obligations.';
comment on column analytics.overdue_trainings.course_title is 'Course title from the training catalogue, or the course id when it has none.';
comment on column analytics.overdue_trainings.overdue_obligations is 'Overdue obligations for the course.';
comment on column analytics.overdue_trainings.people is 'People with the course overdue.';
comment on column analytics.overdue_trainings.earliest_deadline is 'Oldest missed deadline for the course.';
comment on column analytics.overdue_trainings.source_ref is 'Provenance reference of the course figures.';

grant select on
  analytics.compliance_run,
  analytics.personal_compliance,
  analytics.team_compliance,
  analytics.overdue_trainings
to lighthouse_mcp;
