create or replace view analytics.business_unit_people with (security_barrier = true) as
select pr.person_id as id,
       pr.person_id,
       n.display_name,
       hr.record_values::jsonb ->> 'Job Title' as job_title,
       case when pr.bu_supported and pr.primary_bu is not null then pr.primary_bu else 'Unknown' end as business_unit,
       pr.category,
       case pr.category when 'KLx_Int' then 'Internal' when 'KLx_Ext' then 'External' else pr.category end as employee_type,
       pr.state,
       pr.obligations,
       pr.non_compliant,
       pr.at_risk,
       pr.compliant_count,
       pr.manager_person_id,
       r.reference_date,
       'compliance:person:' || pr.person_id as source_ref
from compliance.person_result pr
join analytics_scope.scenario_run b on b.run_id = pr.run_id
join compliance.calculation_run r on r.id = pr.run_id
join compliance.person p on p.id = pr.person_id
left join analytics_scope.person_names n on n.person_id = pr.person_id
left join compliance.source_record hr on hr.dataset_type = 'HR_EMPLOYEES' and hr.natural_key = p.email_key
where pr.active
  and current_setting('lighthouse.role', true) = 'training';

comment on view analytics.business_unit_people is 'Active people of every business unit with their compliance state and obligation counts, from the selected scenario run (baseline by default). Same rows and business unit buckets as the people list of the Training business unit page. Use it for questions about who is in a business unit or which people of a unit are overdue, at risk or compliant. Visible to Training only.';
comment on column analytics.business_unit_people.id is 'Evidence id, same as person_id.';
comment on column analytics.business_unit_people.person_id is 'Opaque person identifier; joins to obligations.person_id and people.person_id.';
comment on column analytics.business_unit_people.display_name is 'Display name from the HR record; null when the person has no HR record.';
comment on column analytics.business_unit_people.job_title is 'Job title from the HR record.';
comment on column analytics.business_unit_people.business_unit is 'Business unit bucket as shown by the dashboard: the primary business unit, or Unknown when it is missing or not supported. Filter with the exact names of business_unit_compliance.bu; a name in a question may be misspelled or misheard by voice transcription, so match it to the closest existing name and say which one was used.';
comment on column analytics.business_unit_people.category is 'Employee category used by the compliance calculation: KLx_Int or KLx_Ext.';
comment on column analytics.business_unit_people.employee_type is 'Internal for KLx_Int, External for KLx_Ext.';
comment on column analytics.business_unit_people.state is 'Compliance state of the person: COMPLIANT, AT_RISK, NON_COMPLIANT, UNRESOLVED or NOT_APPLICABLE.';
comment on column analytics.business_unit_people.obligations is 'Obligations of the person in the calculation.';
comment on column analytics.business_unit_people.non_compliant is 'Overdue (Non-Compliant) obligations.';
comment on column analytics.business_unit_people.at_risk is 'Obligations inside the warning window (At Risk).';
comment on column analytics.business_unit_people.compliant_count is 'Compliant obligations.';
comment on column analytics.business_unit_people.manager_person_id is 'person_id of the direct manager, if any.';
comment on column analytics.business_unit_people.reference_date is 'Reference date of the selected scenario calculation run.';
comment on column analytics.business_unit_people.source_ref is 'Provenance reference of the person result.';

grant select on analytics.business_unit_people to lighthouse_mcp;
