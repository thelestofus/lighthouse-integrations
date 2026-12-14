import { z } from 'zod';
import { MAX_CHARTS } from '../mcp/charts/chart-spec.js';
import type { Report } from './report-catalogue.js';
import { DEFAULT_MONTHS, MAX_PERIOD_DAYS } from './report-period.js';

export const REPORT_TOOL = 'build_report';
export const REPORT_PREVIEW_ROWS = 10;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ReportToolInput {
  readonly report: string;
  readonly from?: string;
  readonly to?: string;
}

export function reportToolDescription(reports: readonly Report[]): string {
  return [
    'Build a ready-made report of charts over the analytics views into the answer in one call, scoped to the person asking. Reports of this profile:',
    ...reports.map((report) => `- ${report.id}: ${report.title}. ${report.description}`),
    `Optional from and to (YYYY-MM-DD, at most ${MAX_PERIOD_DAYS} days apart) limit the period; without them the month series cover the last ${DEFAULT_MONTHS} months up to the data date.`,
    `Returns one marker per chart to write alone on its own line in the answer. Charts without data are left out; charts beyond the ${MAX_CHARTS} of an answer are listed as skipped.`,
  ].join('\n');
}

export function reportToolSchema(reports: readonly [Report, ...Report[]]) {
  const [first, ...others] = reports;
  return {
    report: z.enum([first.id, ...others.map((report) => report.id)]),
    from: z.string().regex(ISO_DATE).optional(),
    to: z.string().regex(ISO_DATE).optional(),
  };
}
