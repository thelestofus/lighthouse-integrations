insert into compliance.person (id, email_key) values
  ('00000000-0000-0000-0000-000000000106', 'manager.four@example.test'),
  ('00000000-0000-0000-0000-000000000107', 'manager.five@example.test'),
  ('00000000-0000-0000-0000-000000000301', 'report.h@example.test'),
  ('00000000-0000-0000-0000-000000000302', 'report.i@example.test'),
  ('00000000-0000-0000-0000-000000000303', 'report.j@example.test'),
  ('00000000-0000-0000-0000-000000000304', 'report.k@example.test');

insert into compliance.source_record (id, dataset_type, natural_key, record_values) values
  ('00000000-0000-0000-0000-00000000c106', 'HR_EMPLOYEES', 'manager.four@example.test', '{"Full Name":"Manager Four"}'),
  ('00000000-0000-0000-0000-00000000c107', 'HR_EMPLOYEES', 'manager.five@example.test', '{"Full Name":"Manager Five"}'),
  ('00000000-0000-0000-0000-00000000c301', 'HR_EMPLOYEES', 'report.h@example.test', '{"Full Name":"Report H"}'),
  ('00000000-0000-0000-0000-00000000c302', 'HR_EMPLOYEES', 'report.i@example.test', '{"Full Name":"Report I"}'),
  ('00000000-0000-0000-0000-00000000c303', 'HR_EMPLOYEES', 'report.j@example.test', '{"Full Name":"Report J"}'),
  ('00000000-0000-0000-0000-00000000c304', 'HR_EMPLOYEES', 'report.k@example.test', '{"Full Name":"Report K"}');

insert into compliance.scenario (id, name, kind, current_run_id) values
  ('00000000-0000-0000-0000-000000000003', 'Never calculated', 'SIMULATION', null);

insert into compliance.person_result (id, run_id, person_id, active, category, primary_bu, bu_supported, manager_person_id, state) values
  ('00000000-0000-0000-0000-000000001406', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000106', true, 'Employee', 'ops', true, null, 'COMPLIANT'),
  ('00000000-0000-0000-0000-000000001407', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000107', true, 'Employee', 'ops', true, null, 'COMPLIANT'),
  ('00000000-0000-0000-0000-000000001501', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000301', true, 'Employee', 'ops', true, '00000000-0000-0000-0000-000000000106', 'COMPLIANT'),
  ('00000000-0000-0000-0000-000000001502', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000302', true, 'Employee', 'ops', true, '00000000-0000-0000-0000-000000000106', 'COMPLIANT'),
  ('00000000-0000-0000-0000-000000001503', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000303', true, 'Employee', 'ops', true, '00000000-0000-0000-0000-000000000106', 'AT_RISK'),
  ('00000000-0000-0000-0000-000000001504', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000304', true, 'Employee', 'ops', true, null, 'NOT_APPLICABLE');

insert into compliance.obligation_result
  (id, run_id, person_id, course_id, kind, deadline, deadline_source, training_status, compliance_status, evidence_date, evidence_activity_id, completed_late) values
  ('00000000-0000-0000-0000-00000000b201', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000301', 'C3', 'PIFOR', date '2031-03-01', 'ENTRY_DATE', 'NOT_STARTED', 'COMPLIANT', null, null, false),
  ('00000000-0000-0000-0000-00000000b202', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000302', 'C1', 'PIFOR', date '2031-05-01', 'ENTRY_DATE', 'COMPLETED', 'COMPLIANT', date '2030-01-15', null, false),
  ('00000000-0000-0000-0000-00000000b203', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000303', 'C2', 'PIFOR', date '2030-06-10', 'ENTRY_DATE', 'NOT_STARTED', 'AT_RISK', null, null, false),
  ('00000000-0000-0000-0000-00000000b204', '00000000-0000-0000-0000-000000000aa1', '00000000-0000-0000-0000-000000000303', 'C3', 'PIFOR', date '2031-01-01', 'ENTRY_DATE', 'NOT_STARTED', 'COMPLIANT', null, null, false);
