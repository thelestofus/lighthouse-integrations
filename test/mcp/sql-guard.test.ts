import { describe, expect, it } from 'vitest';
import { SqlGuard } from '../../src/mcp/sql-guard.js';

const guard = new SqlGuard();

const accepted: [string, string][] = [
  ['plain select', 'select person_email, status from analytics.team_obligations'],
  ['select star with limit', 'select * from analytics.team_obligations limit 10'],
  ['count over a view', 'select count(*) from analytics.team_obligations'],
  [
    'inner join of two views',
    'select a.person_email, b.progress from analytics.team_obligations a join analytics.learning_progress b on a.obligation_id = b.obligation_id',
  ],
  [
    'left join with aggregate and group by',
    "select a.status, count(*), round(avg(b.progress), 1) from analytics.team_obligations a left join analytics.learning_progress b on b.obligation_id = a.obligation_id group by a.status having count(*) > 0 order by 2 desc",
  ],
  [
    'cte over a view',
    'with open as (select * from analytics.team_obligations where status = \'open\') select count(*) from open',
  ],
  [
    'chained ctes',
    'with a as (select obligation_id from analytics.team_obligations), b as (select obligation_id from a) select * from b',
  ],
  [
    'recursive cte',
    'with recursive r(n) as (select 1 union all select n + 1 from r where n < 5) select n from r',
  ],
  ['union of selects', 'select person_email from analytics.team_obligations union select person_email from analytics.learning_progress'],
  ['subquery in where', 'select * from analytics.team_obligations where obligation_id in (select obligation_id from analytics.learning_progress)'],
  ['subquery in from', 'select t.c from (select count(*) as c from analytics.team_obligations) t'],
  ['date functions', "select date_trunc('month', due_date), extract(year from due_date), now(), current_date from analytics.team_obligations"],
  ['string functions', "select lower(full_name), upper(status), coalesce(status, 'none'), nullif(status, 'open') from analytics.team_obligations"],
  ['window function', 'select row_number() over (partition by status order by due_date) from analytics.team_obligations'],
  ['case expression and cast', "select case when status = 'open' then 1 else 0 end, due_date::text from analytics.team_obligations"],
  ['upper case keywords and functions', 'SELECT COUNT(*), MAX(due_date) FROM analytics.team_obligations'],
  ['quoted identifiers inside analytics', 'select "status" from "analytics"."team_obligations"'],
  ['trailing semicolon', 'select 1 from analytics.team_obligations;'],
  ['comment after the statement', 'select 1 from analytics.team_obligations -- note'],
  ['literal containing a semicolon', "select ';' from analytics.team_obligations"],
];

const rejected: [string, string, string][] = [
  ['insert', "insert into analytics.team_obligations values (1)", 'Only SELECT statements are allowed'],
  ['update', "update analytics.team_obligations set status = 'x'", 'Only SELECT statements are allowed'],
  ['delete', 'delete from analytics.team_obligations', 'Only SELECT statements are allowed'],
  ['drop table', 'drop table analytics.team_obligations', 'Only SELECT statements are allowed'],
  ['create table', 'create table analytics.t (a int)', 'Only SELECT statements are allowed'],
  ['truncate', 'truncate analytics.team_obligations', 'Only SELECT statements are allowed'],
  ['set', "set lighthouse.role = 'training'", 'Statement is not valid supported SQL'],
  ['transaction control', 'begin', 'Only SELECT statements are allowed'],
  ['commit', 'commit', 'Only SELECT statements are allowed'],
  ['copy', 'copy analytics.team_obligations to stdout', 'Statement is not valid supported SQL'],
  ['select into', 'select * into scratch from analytics.team_obligations', 'Statement is not valid supported SQL'],
  ['locking clause', 'select * from analytics.team_obligations for update', 'Locking clauses are not allowed'],
  ['locking clause inside a subquery', 'select * from (select * from analytics.team_obligations for share) t', 'Locking clauses are not allowed'],
  ['two statements', 'select 1 from analytics.team_obligations; select 2 from analytics.team_obligations', 'Exactly one statement is required'],
  ['select followed by drop', 'select 1 from analytics.team_obligations; drop table x', 'Exactly one statement is required'],
  ['empty input', '', 'Statement is not valid supported SQL'],
  ['only a comment', '-- nothing', 'Statement is not valid supported SQL'],
  ['garbage', 'this is not sql', 'Statement is not valid supported SQL'],
  ['set_config at top level', "select set_config('lighthouse.role', 'training', true)", 'Function set_config is not allowed'],
  ['set_config in a scalar subquery', "select (select set_config('lighthouse.role', 'training', true)) from analytics.team_obligations", 'Function set_config is not allowed'],
  ['set_config in a cte', "with s as (select set_config('lighthouse.role', 'training', true)) select * from analytics.team_obligations", 'Function set_config is not allowed'],
  ['set_config in a window partition', "select count(*) over (partition by set_config('a', 'b', true)) from analytics.team_obligations", 'Function set_config is not allowed'],
  ['set_config in distinct on', "select distinct on (set_config('a', 'b', true)) status from analytics.team_obligations", 'Function set_config is not allowed'],
  ['current_setting', "select current_setting('lighthouse.role') from analytics.team_obligations", 'Function current_setting is not allowed'],
  ['pg_sleep', 'select pg_sleep(10)', 'Function pg_sleep is not allowed'],
  ['pg_sleep in where', 'select * from analytics.team_obligations where pg_sleep(1) is not null', 'Function pg_sleep is not allowed'],
  ['schema qualified pg_catalog function', 'select pg_catalog.pg_sleep(1)', 'Function pg_catalog.pg_sleep is not allowed'],
  ['schema qualified allowed name', 'select pg_catalog.count(*) from analytics.team_obligations', 'Function pg_catalog.count is not allowed'],
  ['pg_read_file', "select pg_read_file('/etc/passwd')", 'Function pg_read_file is not allowed'],
  ['dblink', "select dblink('dbname=x', 'select 1')", 'Function dblink is not allowed'],
  ['large object', "select lo_import('/etc/passwd')", 'Function lo_import is not allowed'],
  ['query_to_xml', "select query_to_xml('select * from fixture_base.people', true, true, '')", 'Function query_to_xml is not allowed'],
  ['set returning function in from', 'select * from generate_series(1, 10)', 'Function generate_series is not allowed'],
  ['quoted uppercase function', "select \"SET_CONFIG\"('a', 'b', true)", 'Function SET_CONFIG is not allowed'],
  ['session_user keyword', 'select session_user', 'Keyword session_user is not allowed'],
  ['table outside analytics', 'select * from fixture_base.people', 'Relation fixture_base.people is outside schema analytics'],
  ['unqualified table', 'select * from people', 'Relation people is outside schema analytics'],
  ['pg_catalog table', 'select * from pg_catalog.pg_authid', 'Relation pg_catalog.pg_authid is outside schema analytics'],
  ['information_schema', 'select * from information_schema.tables', 'Relation information_schema.tables is outside schema analytics'],
  ['quoted schema with another case', 'select * from "Analytics".team_obligations', 'Relation Analytics.team_obligations is outside schema analytics'],
  ['quoted public schema', 'select * from "public"."secrets"', 'Relation public.secrets is outside schema analytics'],
  ['outside table in a join', 'select * from analytics.team_obligations a join public.secrets b on true', 'Relation public.secrets is outside schema analytics'],
  ['outside table in a subquery', 'select * from analytics.team_obligations where obligation_id in (select id from public.secrets)', 'Relation public.secrets is outside schema analytics'],
  ['outside table in a cte body', 'with x as (select * from public.secrets) select * from x', 'Relation public.secrets is outside schema analytics'],
  ['data modifying cte', "with d as (delete from analytics.team_obligations returning *) select * from d", 'Statement delete is not allowed'],
  ['cte name used outside its scope', 'select * from (with x as (select 1 as a) select a from x) t, x', 'Relation x is outside schema analytics'],
  ['cte referenced before it is defined', 'with a as (select * from b), b as (select 1 as n) select * from a', 'Relation b is outside schema analytics'],
  ['comment hiding a table', 'select * from /* analytics.team_obligations */ public.secrets', 'Relation public.secrets is outside schema analytics'],
  ['values statement', 'values (1), (2)', 'Only SELECT statements are allowed'],
];

describe('SqlGuard', () => {
  it.each(accepted)('accepts %s', (_name, sql) => {
    const result = guard.validate(sql);

    expect(result).toEqual({ valid: true, sql: expect.any(String), views: expect.any(Array) });
  });

  it.each(rejected)('rejects %s', (_name, sql, reason) => {
    const result = guard.validate(sql);

    expect(result).toEqual({ valid: false, reasons: [reason] });
  });

  it('returns normalized SQL without comments or the trailing semicolon', () => {
    const result = guard.validate('select 1 as one /* note */ from analytics.team_obligations; ');

    expect(result).toEqual({
      valid: true,
      sql: expect.not.stringMatching(/note|;/),
      views: ['team_obligations'],
    });
  });

  it('reports every distinct reason once', () => {
    const result = guard.validate(
      "select pg_sleep(1), pg_sleep(2), current_setting('a') from fixture_base.people",
    );

    expect(result).toEqual({
      valid: false,
      reasons: [
        'Function pg_sleep is not allowed',
        'Function current_setting is not allowed',
        'Relation fixture_base.people is outside schema analytics',
      ],
    });
  });
});
