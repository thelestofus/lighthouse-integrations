update compliance.source_record
set record_values = '{"Full Name":"Report A","Job Title":"Analyst"}'
where dataset_type = 'HR_EMPLOYEES' and natural_key = 'report.a@example.test';

update compliance.person_result
set category = 'KLx_Int', obligations = 4, non_compliant = 2, at_risk = 1, compliant_count = 1
where id = '00000000-0000-0000-0000-000000001201';

update compliance.person_result
set category = 'KLx_Ext', bu_supported = false, obligations = 1, non_compliant = 0, at_risk = 1, compliant_count = 0
where id = '00000000-0000-0000-0000-000000001202';
