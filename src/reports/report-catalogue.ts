import type { ChartRequest } from '../mcp/charts/chart-spec.js';
import type { Role } from '../platform/auth/user-context.js';
import type { MonthWindow } from './report-period.js';

export type ChartLayout = Omit<ChartRequest, 'sql'>;

export interface ReportDate {
  readonly column: string;
  readonly window?: MonthWindow;
}

export interface ReportChart {
  readonly id: string;
  readonly layout: ChartLayout;
  readonly sql: (period: string) => string;
  readonly date?: ReportDate;
}

export interface Report {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly roles: readonly Role[];
  readonly charts: readonly ReportChart[];
}

type KpiPart = readonly [label: string, expression: string];

const KPI_FIELDS = { category: 'label', value: 'value' } as const;
const MONTH_FIELDS = { category: 'month', series: 'state', value: 'obligations' } as const;

function month(column: string): string {
  return `to_char(${column}, 'YYYY-MM')`;
}

function countWhere(condition: string): string {
  return `sum(case when ${condition} then 1 else 0 end)`;
}

function stateCount(state: string, label = state): KpiPart {
  return [label, countWhere(`state = '${state}'`)];
}

function kpi(source: string, parts: readonly KpiPart[]): string {
  const totals = parts.map(([, expression], index) => `${expression} as v${index}`).join(', ');
  const rows = parts.map(([label], index) => `select '${label}' as label, v${index} as value, ${index} as position, total_rows from totals`).join(' union all ');
  return `with totals as (select count(*) as total_rows, ${totals} from ${source}) select label, value from (${rows}) parts where total_rows > 0 order by position`;
}

function openDeadlines(source: string, period: string): string {
  return `select ${month('o.deadline')} as month, o.state, count(*) as obligations from ${source} where o.state <> 'COMPLETED' and ${period} group by 1, 2 order by 1, 2`;
}

const DEADLINE_MONTHS: ReportDate = { column: 'o.deadline', window: 'ahead' };
const REQUEST_DATE: ReportDate = { column: 'request_date' };
const REQUEST_MONTHS: ReportDate = { column: 'request_date', window: 'past' };
const ACTIVITY_DATE: ReportDate = { column: 'activity_date' };
const ACTIVITY_MONTHS: ReportDate = { column: 'activity_date', window: 'past' };
const SYNC_DATE: ReportDate = { column: 's.created_at' };

const DURATION_POSITION =
  'case when duration_hours is null then 0 when duration_hours < 1 then 1 when duration_hours < 2 then 2 when duration_hours < 4 then 3 when duration_hours < 8 then 4 else 5 end';
const DURATION_LABEL =
  "case position when 0 then 'No duration' when 1 then 'Under 1 h' when 2 then '1 to 2 h' when 3 then '2 to 4 h' when 4 then '4 to 8 h' else '8 h or more' end";
const SYNC_MEASURES: readonly KpiPart[] = [
  ['Kept', 'kept'],
  ['Added', 'added'],
  ['Removed', 'removed'],
  ['Field changes', 'field_changes'],
];
const SYNC_RUN_LIMIT = 40;

const complianceOverview: Report = {
  id: 'compliance_overview',
  title: 'Compliance overview',
  description: 'Compliance by state, business unit, course and deadline.',
  roles: ['training'],
  charts: [
    {
      id: 'compliance_headline',
      layout: { type: 'kpi', title: 'Compliance at a glance', unit: 'count', fields: KPI_FIELDS },
      sql: () =>
        kpi('analytics.business_unit_people', [
          ['People', 'count(*)'],
          stateCount('COMPLIANT', 'Compliant'),
          stateCount('AT_RISK', 'At Risk'),
          stateCount('NON_COMPLIANT', 'Non-Compliant'),
        ]),
    },
    {
      id: 'people_by_unit_state',
      layout: { type: 'stacked_bar', title: 'People by business unit and state', unit: 'count', fields: { category: 'business_unit', series: 'state', value: 'people' } },
      sql: () => 'select business_unit, state, count(*) as people from analytics.business_unit_people group by 1, 2 order by 1, 2',
    },
    {
      id: 'rate_by_unit',
      layout: { type: 'bar', title: 'Employee compliance rate by business unit', unit: 'percent', fields: { category: 'bu', value: 'rate' } },
      sql: () => 'select bu, employee_rate as rate from analytics.business_unit_compliance where employee_rate is not null order by 2 desc, 1',
    },
    {
      id: 'overdue_courses',
      layout: { type: 'bar', title: 'Courses with the most overdue obligations', unit: 'count', fields: { category: 'course_title', value: 'overdue_obligations' } },
      sql: () => 'select course_title, overdue_obligations from analytics.overdue_trainings order by 2 desc, 1 limit 15',
    },
    {
      id: 'deadlines_by_month',
      layout: { type: 'stacked_column', title: 'Open obligations by deadline month', unit: 'count', fields: MONTH_FIELDS },
      sql: (period) => openDeadlines('analytics.obligations o join analytics.people p on p.person_id = o.person_id and p.active', period),
      date: DEADLINE_MONTHS,
    },
  ],
};

const requestsPipeline: Report = {
  id: 'requests_pipeline',
  title: 'Training requests',
  description: 'Training requests by stage, state, business unit, cost and month.',
  roles: ['training', 'manager', 'finance', 'employee'],
  charts: [
    {
      id: 'requests_headline',
      layout: { type: 'kpi', title: 'Requests at a glance', unit: 'count', fields: KPI_FIELDS },
      sql: (period) =>
        kpi(`analytics.training_requests where ${period}`, [
          ['Requests', 'count(*)'],
          stateCount('PENDING'),
          stateCount('APPROVED'),
          stateCount('IMPLEMENTED'),
          stateCount('REJECTED'),
        ]),
      date: REQUEST_DATE,
    },
    {
      id: 'requests_by_stage',
      layout: { type: 'column', title: 'Open requests by stage', unit: 'count', fields: { category: 'stage', value: 'requests' } },
      sql: (period) =>
        `select coalesce(stage, 'No stage') as stage, count(*) as requests from analytics.training_requests where state = 'PENDING' and ${period} group by 1 order by min(case stage when 'MANAGER' then 1 when 'TRAINING' then 2 when 'FINANCE' then 3 else 4 end)`,
      date: REQUEST_DATE,
    },
    {
      id: 'requests_by_unit_state',
      layout: { type: 'stacked_bar', title: 'Requests by business unit and state', unit: 'count', fields: { category: 'business_unit', series: 'state', value: 'requests' } },
      sql: (period) => `select business_unit, state, count(*) as requests from analytics.training_requests where ${period} group by 1, 2 order by 1, 2`,
      date: REQUEST_DATE,
    },
    {
      id: 'cost_by_unit',
      layout: { type: 'bar', title: 'Requested cost by business unit', unit: 'currency', fields: { category: 'business_unit', value: 'cost' } },
      sql: (period) => `select business_unit, round(sum(cost_eur), 2) as cost from analytics.training_requests where paid and ${period} group by 1 order by 2 desc, 1`,
      date: REQUEST_DATE,
    },
    {
      id: 'paid_split',
      layout: { type: 'segmented', title: 'Paid and free requests', unit: 'count', fields: { category: 'kind', value: 'requests' } },
      sql: (period) =>
        `select case when paid then 'Paid' else 'Free' end as kind, count(*) as requests from analytics.training_requests where ${period} group by 1 order by min(case when paid then 0 else 1 end)`,
      date: REQUEST_DATE,
    },
    {
      id: 'requests_by_month',
      layout: { type: 'stacked_column', title: 'Requests by month', unit: 'count', fields: { category: 'month', series: 'state', value: 'requests' } },
      sql: (period) => `select ${month('request_date')} as month, state, count(*) as requests from analytics.training_requests where ${period} group by 1, 2 order by 1, 2`,
      date: REQUEST_MONTHS,
    },
  ],
};

const learningActivity: Report = {
  id: 'learning_activity',
  title: 'Learning activity',
  description: 'Training hours, completions and content by platform and month.',
  roles: ['training', 'manager', 'employee'],
  charts: [
    {
      id: 'hours_by_month',
      layout: { type: 'line', title: 'Training hours by month and platform', unit: 'hours', fields: { category: 'month', series: 'provider', value: 'hours' } },
      sql: (period) =>
        `select ${month('activity_date')} as month, provider, round(sum(hours), 1) as hours from analytics.activities where hours is not null and ${period} group by 1, 2 order by 1, 2`,
      date: ACTIVITY_MONTHS,
    },
    {
      id: 'completions_by_platform',
      layout: { type: 'bar', title: 'Completed activities by platform', unit: 'count', fields: { category: 'provider', value: 'completed' } },
      sql: (period) => `select provider, count(*) as completed from analytics.activities where completed and ${period} group by 1 order by 2 desc, 1`,
      date: ACTIVITY_DATE,
    },
    {
      id: 'top_content',
      layout: { type: 'bar', title: 'Most completed content', unit: 'count', fields: { category: 'content_name', value: 'completions' } },
      sql: (period) =>
        `select content_name, count(*) as completions from analytics.activities where completed and content_name is not null and ${period} group by 1 order by 2 desc, 1 limit 15`,
      date: ACTIVITY_DATE,
    },
    {
      id: 'hours_by_platform_type',
      layout: { type: 'treemap', title: 'Hours by platform and content type', unit: 'hours', fields: { category: 'content_type', series: 'provider', value: 'hours' } },
      sql: (period) =>
        `select coalesce(content_type, 'No type') as content_type, provider, round(sum(hours), 1) as hours from analytics.activities where hours > 0 and ${period} group by 1, 2 order by 3 desc, 2, 1`,
      date: ACTIVITY_DATE,
    },
  ],
};

const catalogue: Report = {
  id: 'catalogue',
  title: 'Course catalogue',
  description: 'Courses by provider, category, duration and cost.',
  roles: ['training'],
  charts: [
    {
      id: 'catalogue_headline',
      layout: { type: 'kpi', title: 'Catalogue at a glance', unit: 'count', fields: KPI_FIELDS },
      sql: () =>
        kpi('analytics.courses', [
          ['Courses', 'count(*)'],
          ['Active', countWhere('active')],
          ['Paid', countWhere('cost_eur > 0')],
          ['Self-enrol', countWhere('can_self_enrol')],
        ]),
    },
    {
      id: 'courses_by_provider_category',
      layout: { type: 'treemap', title: 'Courses by provider and category', unit: 'count', fields: { category: 'category', series: 'provider', value: 'courses' } },
      sql: () =>
        "select coalesce(category, 'No category') as category, coalesce(provider, 'No provider') as provider, count(*) as courses from analytics.courses group by 1, 2 order by 3 desc, 2, 1",
    },
    {
      id: 'courses_by_duration',
      layout: { type: 'column', title: 'Courses by duration', unit: 'count', fields: { category: 'duration', value: 'courses' } },
      sql: () => `with sized as (select ${DURATION_POSITION} as position from analytics.courses) select ${DURATION_LABEL} as duration, count(*) as courses from sized group by position order by position`,
    },
    {
      id: 'duration_coverage',
      layout: { type: 'segmented', title: 'Courses with and without a duration', unit: 'count', fields: { category: 'coverage', value: 'courses' } },
      sql: () =>
        "select case when duration_hours is null then 'No duration' else 'With duration' end as coverage, count(*) as courses from analytics.courses group by 1 order by min(case when duration_hours is null then 1 else 0 end)",
    },
  ],
};

const certifications: Report = {
  id: 'certifications',
  title: 'Certifications',
  description: 'Certifications by status, expiry month and role relevance.',
  roles: ['training', 'employee'],
  charts: [
    {
      id: 'certifications_by_status',
      layout: { type: 'segmented', title: 'Certifications by status', unit: 'count', fields: { category: 'status', value: 'certifications' } },
      sql: () => 'select status, count(*) as certifications from analytics.certifications group by 1 order by 2 desc, 1',
    },
    {
      id: 'expiring_by_month',
      layout: { type: 'column', title: 'Certifications expiring by month', unit: 'count', fields: { category: 'month', value: 'certifications' } },
      sql: (period) => `select ${month('expires_on')} as month, count(*) as certifications from analytics.certifications where ${period} group by 1 order by 1`,
      date: { column: 'expires_on', window: 'ahead' },
    },
    {
      id: 'role_relevance',
      layout: { type: 'column', title: 'Certifications by status and role relevance', unit: 'count', fields: { category: 'relevance', series: 'status', value: 'certifications' } },
      sql: () =>
        "select case when role_relevant then 'Role relevant' else 'Not role relevant' end as relevance, status, count(*) as certifications from analytics.certifications group by 1, 2 order by 1 desc, 2",
    },
  ],
};

const ifcamHistory: Report = {
  id: 'ifcam_history',
  title: 'IFCAM sync history',
  description: 'Records and changes of each IFCAM synchronisation.',
  roles: ['training'],
  charts: [
    {
      id: 'sync_runs',
      layout: {
        type: 'column',
        title: 'Records per sync run',
        note: `Up to the ${SYNC_RUN_LIMIT} most recent runs.`,
        unit: 'count',
        fields: { category: 'run', series: 'measure', value: 'records' },
      },
      sql: (period) => {
        const measures = SYNC_MEASURES.map(
          ([label, column], index) => `select s.created_at, to_char(s.created_at, 'YYYY-MM-DD HH24:MI:SS') as run, '${label}' as measure, ${index} as position, s.${column} as records from runs s`,
        ).join(' union all ');
        return `with runs as (select s.created_at, s.kept, s.added, s.removed, s.field_changes from analytics.ifcam_syncs s where ${period} order by s.created_at desc limit ${SYNC_RUN_LIMIT}) select run, measure, records from (${measures}) measures order by created_at, position`;
      },
      date: SYNC_DATE,
    },
    {
      id: 'changes_by_field',
      layout: { type: 'bar', title: 'Field changes by field', unit: 'count', fields: { category: 'field', value: 'changes' } },
      sql: (period) =>
        `select ch.field, count(*) as changes from analytics.ifcam_sync_changes ch join analytics.ifcam_syncs s on s.id = ch.sync_run_id where ch.action = 'Modified' and ${period} group by 1 order by 2 desc, 1 limit 40`,
      date: SYNC_DATE,
    },
    {
      id: 'changes_by_cause',
      layout: { type: 'bar', title: 'Changes by cause', unit: 'count', fields: { category: 'cause', value: 'changes' } },
      sql: (period) =>
        `select ch.cause, count(*) as changes from analytics.ifcam_sync_changes ch join analytics.ifcam_syncs s on s.id = ch.sync_run_id where ${period} group by 1 order by 2 desc, 1 limit 40`,
      date: SYNC_DATE,
    },
  ],
};

const teamOverview: Report = {
  id: 'team_overview',
  title: 'Team overview',
  description: 'Your team by compliance state, overdue obligations and deadlines.',
  roles: ['manager'],
  charts: [
    {
      id: 'team_headline',
      layout: { type: 'kpi', title: 'Team at a glance', unit: 'count', fields: KPI_FIELDS },
      sql: () =>
        kpi('analytics.team_compliance', [
          ['People', 'sum(people)'],
          ['Compliant', 'sum(compliant_people)'],
          ['At Risk', 'sum(at_risk_people)'],
          ['Non-Compliant', 'sum(non_compliant_people)'],
        ]),
    },
    {
      id: 'team_people_state',
      layout: { type: 'segmented', title: 'Team by compliance state', unit: 'count', fields: { category: 'state', value: 'people' } },
      sql: () => 'select state, count(*) as people from analytics.people group by 1 order by 2 desc, 1',
    },
    {
      id: 'overdue_by_person',
      layout: { type: 'bar', title: 'Overdue obligations by person', unit: 'count', fields: { category: 'person', value: 'overdue' } },
      sql: () =>
        "select coalesce(person_name, 'No name') as person, count(*) as overdue from analytics.obligations where state = 'OVERDUE' group by person_id, person_name order by 2 desc, 1 limit 20",
    },
    {
      id: 'team_deadlines',
      layout: { type: 'stacked_column', title: 'Open obligations by deadline month', unit: 'count', fields: MONTH_FIELDS },
      sql: (period) => openDeadlines('analytics.obligations o', period),
      date: DEADLINE_MONTHS,
    },
  ],
};

const financeSpend: Report = {
  id: 'finance_spend',
  title: 'Paid training spend',
  description: 'Paid requests by decision, month and business unit.',
  roles: ['finance'],
  charts: [
    {
      id: 'spend_headline',
      layout: { type: 'kpi', title: 'Spend at a glance', unit: 'currency', fields: KPI_FIELDS },
      sql: (period) =>
        kpi(
          `analytics.training_requests where paid and ${period}`,
          ['PENDING', 'APPROVED', 'IMPLEMENTED', 'REJECTED'].map((state): KpiPart => [state, `round(sum(case when state = '${state}' then cost_eur else 0 end), 2)`]),
        ),
      date: REQUEST_DATE,
    },
    {
      id: 'spend_by_month',
      layout: { type: 'stacked_column', title: 'Paid request cost by month', unit: 'currency', fields: { category: 'month', series: 'state', value: 'cost' } },
      sql: (period) =>
        `select ${month('request_date')} as month, state, round(sum(cost_eur), 2) as cost from analytics.training_requests where paid and ${period} group by 1, 2 order by 1, 2`,
      date: REQUEST_MONTHS,
    },
    {
      id: 'spend_by_unit',
      layout: { type: 'bar', title: 'Paid request cost by business unit', unit: 'currency', fields: { category: 'business_unit', series: 'state', value: 'cost' } },
      sql: (period) =>
        `select business_unit, state, round(sum(cost_eur), 2) as cost from analytics.training_requests where paid and ${period} group by 1, 2 order by 1, 2`,
      date: REQUEST_DATE,
    },
    {
      id: 'requests_by_decision',
      layout: { type: 'segmented', title: 'Paid requests by decision', unit: 'count', fields: { category: 'state', value: 'requests' } },
      sql: (period) => `select state, count(*) as requests from analytics.training_requests where paid and ${period} group by 1 order by 2 desc, 1`,
      date: REQUEST_DATE,
    },
  ],
};

const myProgress: Report = {
  id: 'my_progress',
  title: 'My progress',
  description: 'Your obligations, deadlines and training hours.',
  roles: ['employee'],
  charts: [
    {
      id: 'my_headline',
      layout: { type: 'kpi', title: 'My training at a glance', unit: 'count', fields: KPI_FIELDS },
      sql: () =>
        kpi('analytics.personal_compliance', [
          ['Obligations', 'sum(obligations)'],
          ['Completed', 'sum(completed)'],
          ['At Risk', 'sum(at_risk)'],
          ['Non-Compliant', 'sum(non_compliant)'],
        ]),
    },
    {
      id: 'my_obligations_state',
      layout: { type: 'segmented', title: 'My obligations by state', unit: 'count', fields: { category: 'state', value: 'obligations' } },
      sql: () => 'select state, count(*) as obligations from analytics.obligations group by 1 order by 2 desc, 1',
    },
    {
      id: 'my_deadlines',
      layout: { type: 'stacked_column', title: 'My open obligations by deadline month', unit: 'count', fields: MONTH_FIELDS },
      sql: (period) => openDeadlines('analytics.obligations o', period),
      date: DEADLINE_MONTHS,
    },
    {
      id: 'my_hours_by_month',
      layout: { type: 'line', title: 'My training hours by month', unit: 'hours', fields: { category: 'month', value: 'hours' } },
      sql: (period) =>
        `select ${month('activity_date')} as month, round(sum(hours), 1) as hours from analytics.activities where hours is not null and ${period} group by 1 order by 1`,
      date: ACTIVITY_MONTHS,
    },
    {
      id: 'my_hours_by_platform',
      layout: { type: 'bar', title: 'My training hours by platform', unit: 'hours', fields: { category: 'provider', value: 'hours' } },
      sql: (period) => `select provider, round(sum(hours), 1) as hours from analytics.activities where hours > 0 and ${period} group by 1 order by 2 desc, 1`,
      date: ACTIVITY_DATE,
    },
  ],
};

export const REPORTS: readonly Report[] = [
  complianceOverview,
  requestsPipeline,
  learningActivity,
  catalogue,
  certifications,
  ifcamHistory,
  teamOverview,
  financeSpend,
  myProgress,
];

export function reportsFor(role: Role): readonly Report[] {
  return REPORTS.filter((report) => report.roles.includes(role));
}

export function reportFor(role: Role, id: string): Report | undefined {
  return reportsFor(role).find((report) => report.id === id);
}
