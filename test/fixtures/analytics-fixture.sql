create schema fixture_base;

create table fixture_base.people (
  email text primary key,
  full_name text not null,
  manager_email text references fixture_base.people (email),
  department text not null
);

create table fixture_base.obligations (
  id integer primary key,
  person_email text not null references fixture_base.people (email),
  title text not null,
  status text not null,
  progress integer not null,
  due_date date not null
);

insert into fixture_base.people (email, full_name, manager_email, department) values
  ('manager.one@example.test', 'Manager One', null, 'ops'),
  ('manager.two@example.test', 'Manager Two', null, 'ops'),
  ('finance.one@example.test', 'Finance One', null, 'finance'),
  ('training.one@example.test', 'Training One', null, 'training'),
  ('report.a@example.test', 'Report A', 'manager.one@example.test', 'ops'),
  ('report.b@example.test', 'Report B', 'manager.one@example.test', 'ops'),
  ('report.c@example.test', 'Report C', 'manager.two@example.test', 'ops'),
  ('report.d@example.test', 'Report D', 'manager.two@example.test', 'ops');

insert into fixture_base.obligations (id, person_email, title, status, progress, due_date) values
  (1, 'report.a@example.test', 'Safety course', 'open', 10, date '2030-01-10'),
  (2, 'report.a@example.test', 'Privacy course', 'done', 100, date '2030-02-10'),
  (3, 'report.b@example.test', 'Safety course', 'open', 40, date '2030-01-10'),
  (4, 'report.b@example.test', 'Privacy course', 'open', 0, date '2030-02-10'),
  (5, 'report.c@example.test', 'Safety course', 'done', 100, date '2030-01-10'),
  (6, 'report.c@example.test', 'Privacy course', 'open', 20, date '2030-02-10'),
  (7, 'report.d@example.test', 'Safety course', 'open', 60, date '2030-01-10'),
  (8, 'report.d@example.test', 'Privacy course', 'done', 100, date '2030-02-10');

create schema analytics;

create view analytics.team_obligations with (security_barrier = true) as
select p.email as person_email,
       p.full_name,
       o.id as obligation_id,
       o.title,
       o.status,
       o.due_date
from fixture_base.people p
join fixture_base.obligations o on o.person_email = p.email
where case current_setting('lighthouse.role', true)
        when 'manager' then p.manager_email = current_setting('lighthouse.person_email', true)
        when 'employee' then p.email = current_setting('lighthouse.person_email', true)
        when 'training' then true
        when 'finance' then true
        else false
      end;

create view analytics.learning_progress with (security_barrier = true) as
select p.email as person_email,
       o.id as obligation_id,
       o.progress
from fixture_base.people p
join fixture_base.obligations o on o.person_email = p.email
where case current_setting('lighthouse.role', true)
        when 'manager' then p.manager_email = current_setting('lighthouse.person_email', true)
        when 'employee' then p.email = current_setting('lighthouse.person_email', true)
        when 'training' then true
        else false
      end;

create view analytics.number_series as
select n from generate_series(1, 3000) as n;

comment on view analytics.team_obligations is 'Obligations visible to the current person';
comment on column analytics.team_obligations.status is 'open or done';
comment on view analytics.learning_progress is 'Learning progress per obligation';

create view analytics.restricted_view as select 1 as secret;

grant usage on schema analytics to lighthouse_mcp;
grant select on analytics.team_obligations, analytics.learning_progress, analytics.number_series to lighthouse_mcp;
