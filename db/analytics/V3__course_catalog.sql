create or replace view analytics.courses with (security_barrier = true) as
select c.course_id as id,
       c.title,
       c.category,
       c.provider,
       c.duration_hours,
       c.cost_eur,
       c.active,
       c.active and c.cost_eur = 0 and required.mandatory is null and assigned.state is null as can_self_enrol,
       c.active and c.cost_eur > 0 as needs_request,
       required.mandatory is not null as mandatory_for_me,
       assigned.state as my_assignment_state,
       assigned.type as my_assignment_type,
       c.external_url,
       c.version,
       'learning:course:' || c.course_id as source_ref
from learning.course c
left join lateral (
  select a.state, a.type
  from learning.assignment a
  where a.course_id = c.course_id
    and a.person_id in (select ca.person_id from analytics_scope.caller ca)
  order by a.created_at desc
  limit 1
) assigned on true
left join lateral (
  select true as mandatory
  from compliance.obligation_result o
  join analytics_scope.scenario_run b on b.run_id = o.run_id
  where o.course_id = c.course_id
    and o.person_id in (select ca.person_id from analytics_scope.caller ca)
  limit 1
) required on true
where current_setting('lighthouse.role', true) in ('employee', 'manager', 'training');

comment on view analytics.courses is 'Course catalogue with cost, duration and what the person asking can do with each course.';
comment on column analytics.courses.id is 'Course id.';
comment on column analytics.courses.title is 'Course title.';
comment on column analytics.courses.category is 'Catalogue category.';
comment on column analytics.courses.provider is 'Content provider.';
comment on column analytics.courses.duration_hours is 'Course duration in hours, null when the catalogue has none.';
comment on column analytics.courses.cost_eur is 'Course cost in EUR, 0 for free courses.';
comment on column analytics.courses.active is 'True when the course is open in the catalogue.';
comment on column analytics.courses.can_self_enrol is 'True when the person asking can enrol right away: active, free, not mandatory for them and not already assigned to them.';
comment on column analytics.courses.needs_request is 'True when the course is active and paid, so it needs a training request.';
comment on column analytics.courses.mandatory_for_me is 'True when the course is a mandatory obligation of the person asking.';
comment on column analytics.courses.my_assignment_state is 'State of the latest assignment of this course to the person asking, null when none.';
comment on column analytics.courses.my_assignment_type is 'Type of that assignment: RECOMMENDED, MANDATORY or VOLUNTARY.';
comment on column analytics.courses.external_url is 'Link to the course at the provider.';
comment on column analytics.courses.version is 'Course version.';
comment on column analytics.courses.source_ref is 'Provenance reference of the course.';

grant select on analytics.courses to lighthouse_mcp;
