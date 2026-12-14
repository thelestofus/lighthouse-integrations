export const MAX_PERIOD_DAYS = 1826;
export const DEFAULT_MONTHS = 24;
export const AHEAD_MONTHS = 12;
export const MAX_MONTHS = 36;

export const PAST_WINDOW_NOTE = 'Last 24 months up to the data date.';
export const AHEAD_WINDOW_NOTE = 'From 24 months before to 12 months after the data date.';
export const CLAMPED_WINDOW_NOTE = 'Last 36 months of the selected period.';

const ISO_DATE = /^(19|2\d)\d{2}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export type MonthWindow = 'past' | 'ahead';

export interface ReportPeriod {
  readonly from?: string;
  readonly to?: string;
}

export interface ChartRange {
  readonly period: ReportPeriod;
  readonly note?: string;
}

export type PeriodInput = { readonly from?: unknown; readonly to?: unknown };

export type PeriodParse = { readonly period: ReportPeriod } | { readonly problem: string };

function utcDay(value: string): Date {
  const [year = 0, month = 1, day = 1] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function isoOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isRealDate(value: string): boolean {
  return ISO_DATE.test(value) && isoOf(utcDay(value)) === value;
}

function daysBetween(from: string, to: string): number {
  return Math.round((utcDay(to).getTime() - utcDay(from).getTime()) / DAY_MS);
}

function monthIndex(value: string): number {
  const date = utcDay(value);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function firstDayOf(index: number): string {
  const date = new Date(0);
  date.setUTCFullYear(Math.floor(index / 12), index % 12, 1);
  return isoOf(date);
}

function lastDayOf(index: number): string {
  const date = new Date(0);
  date.setUTCFullYear(Math.floor(index / 12), (index % 12) + 1, 0);
  return isoOf(date);
}

function latest(first: string, second: string): string {
  return first > second ? first : second;
}

function dateOf(name: string, value: unknown): string | undefined | { readonly problem: string } {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !isRealDate(value)) return { problem: `${name} must be a real date in YYYY-MM-DD format` };
  return value;
}

export function parsePeriod(input: PeriodInput): PeriodParse {
  const from = dateOf('from', input.from);
  const to = dateOf('to', input.to);
  if (typeof from === 'object') return from;
  if (typeof to === 'object') return to;
  if (from !== undefined && to !== undefined) {
    if (from > to) return { problem: 'from must not be after to' };
    if (daysBetween(from, to) > MAX_PERIOD_DAYS) return { problem: `The period must not be longer than ${MAX_PERIOD_DAYS} days` };
  }
  return { period: { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) } };
}

function nextDay(value: string): string {
  return isoOf(new Date(utcDay(value).getTime() + DAY_MS));
}

export function periodPredicate(column: string, period: ReportPeriod): string {
  const bounds = [
    ...(period.from === undefined ? [] : [`${column} >= '${period.from}'::date`]),
    ...(period.to === undefined ? [] : [`${column} < '${nextDay(period.to)}'::date`]),
  ];
  return bounds.length === 0 ? 'true' : `(${bounds.join(' and ')})`;
}

function defaultWindow(window: MonthWindow, anchor: string): Required<ReportPeriod> {
  const current = monthIndex(anchor);
  const from = firstDayOf(current - (DEFAULT_MONTHS - 1));
  return { from, to: window === 'past' ? anchor : lastDayOf(current + AHEAD_MONTHS) };
}

export function chartRange(period: ReportPeriod, anchor: string, window?: MonthWindow): ChartRange {
  if (window === undefined) return { period };
  const base = defaultWindow(window, anchor);
  if (period.from === undefined && period.to === undefined) {
    return { period: base, note: window === 'past' ? PAST_WINDOW_NOTE : AHEAD_WINDOW_NOTE };
  }
  const to = period.to ?? latest(base.to, period.from ?? base.to);
  const from = period.from ?? firstDayOf(monthIndex(to) - (DEFAULT_MONTHS - 1));
  if (monthIndex(to) - monthIndex(from) < MAX_MONTHS) return { period: { from, to } };
  return { period: { from: firstDayOf(monthIndex(to) - (MAX_MONTHS - 1)), to }, note: CLAMPED_WINDOW_NOTE };
}
