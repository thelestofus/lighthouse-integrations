import { describe, expect, it } from 'vitest';
import {
  AHEAD_WINDOW_NOTE,
  CLAMPED_WINDOW_NOTE,
  PAST_WINDOW_NOTE,
  chartRange,
  parsePeriod,
  periodPredicate,
} from '../../src/reports/report-period.js';

describe('report period', () => {
  it('accepts a missing, a partial and a full period of real dates', () => {
    expect(parsePeriod({})).toEqual({ period: {} });
    expect(parsePeriod({ from: '2024-02-29' })).toEqual({ period: { from: '2024-02-29' } });
    expect(parsePeriod({ to: '2026-12-10' })).toEqual({ period: { to: '2026-12-10' } });
    expect(parsePeriod({ from: '2026-01-01', to: '2026-01-01' })).toEqual({ period: { from: '2026-01-01', to: '2026-01-01' } });
    expect(parsePeriod({ from: '2021-01-01', to: '2026-01-01' })).toEqual({ period: { from: '2021-01-01', to: '2026-01-01' } });
  });

  it.each([
    [{ from: '2026-1-01' }, 'from must be a real date in YYYY-MM-DD format'],
    [{ from: '2026-02-30' }, 'from must be a real date in YYYY-MM-DD format'],
    [{ to: '2025-02-29' }, 'to must be a real date in YYYY-MM-DD format'],
    [{ to: '2026-13-01' }, 'to must be a real date in YYYY-MM-DD format'],
    [{ from: '0000-01-01' }, 'from must be a real date in YYYY-MM-DD format'],
    [{ from: "2026-01-01' or '1'='1" }, 'from must be a real date in YYYY-MM-DD format'],
    [{ from: ['2026-01-01', '2026-02-01'] }, 'from must be a real date in YYYY-MM-DD format'],
    [{ to: 20260101 }, 'to must be a real date in YYYY-MM-DD format'],
    [{ from: '2026-02-02', to: '2026-02-01' }, 'from must not be after to'],
    [{ from: '2021-01-01', to: '2026-01-02' }, 'The period must not be longer than 1826 days'],
  ])('refuses %j', (input, problem) => {
    expect(parsePeriod(input)).toEqual({ problem });
  });

  it('covers the last 24 months up to the data date for a past month series without a period', () => {
    expect(chartRange({}, '2026-12-10', 'past')).toEqual({ period: { from: '2025-01-01', to: '2026-12-10' }, note: PAST_WINDOW_NOTE });
  });

  it('covers 24 months back and 12 ahead for a deadline month series without a period', () => {
    expect(chartRange({}, '2026-12-10', 'ahead')).toEqual({ period: { from: '2025-01-01', to: '2027-12-31' }, note: AHEAD_WINDOW_NOTE });
    expect(chartRange({}, '2024-02-29', 'ahead')).toEqual({ period: { from: '2022-03-01', to: '2025-02-28' }, note: AHEAD_WINDOW_NOTE });
  });

  it('uses the period given for month series and fills a missing bound', () => {
    expect(chartRange({ from: '2026-01-01', to: '2026-03-31' }, '2026-12-10', 'past')).toEqual({ period: { from: '2026-01-01', to: '2026-03-31' } });
    expect(chartRange({ from: '2026-06-15' }, '2026-12-10', 'past')).toEqual({ period: { from: '2026-06-15', to: '2026-12-10' } });
    expect(chartRange({ from: '2027-02-01' }, '2026-12-10', 'past')).toEqual({ period: { from: '2027-02-01', to: '2027-02-01' } });
    expect(chartRange({ from: '2026-06-15' }, '2026-12-10', 'ahead')).toEqual({ period: { from: '2026-06-15', to: '2027-12-31' } });
    expect(chartRange({ to: '2026-06-30' }, '2026-12-10', 'past')).toEqual({ period: { from: '2024-07-01', to: '2026-06-30' } });
  });

  it('keeps the last 36 months of a longer period so a month series stays within the chart limits', () => {
    expect(chartRange({ from: '2021-12-13', to: '2026-12-12' }, '2026-12-12', 'past')).toEqual({
      period: { from: '2024-01-01', to: '2026-12-12' },
      note: CLAMPED_WINDOW_NOTE,
    });
    expect(chartRange({ from: '2024-01-01', to: '2026-12-31' }, '2026-12-12', 'past')).toEqual({ period: { from: '2024-01-01', to: '2026-12-31' } });
  });

  it('passes the period unchanged to a chart that is not a month series', () => {
    expect(chartRange({}, '2026-12-10')).toEqual({ period: {} });
    expect(chartRange({ from: '2026-01-01' }, '2026-12-10')).toEqual({ period: { from: '2026-01-01' } });
  });

  it('turns a period into date literals with an exclusive upper bound so timestamps of the last day count', () => {
    expect(periodPredicate('s.created_at', {})).toBe('true');
    expect(periodPredicate('request_date', { from: '2026-01-01' })).toBe("(request_date >= '2026-01-01'::date)");
    expect(periodPredicate('request_date', { to: '2026-12-31' })).toBe("(request_date < '2027-01-01'::date)");
    expect(periodPredicate('o.deadline', { from: '2024-02-01', to: '2024-02-28' })).toBe("(o.deadline >= '2024-02-01'::date and o.deadline < '2024-02-29'::date)");
  });
});
