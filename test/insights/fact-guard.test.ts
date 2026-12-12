import { describe, expect, it } from 'vitest';
import { FactGuard } from '../../src/insights/fact-guard.js';

const FACTS = {
  requester: 'p1',
  requestedCost: '150 EUR',
  cataloguePrice: '0 EUR',
  completedOn: '12/03/2026',
  fieldChanges: 1980,
  rate: 87.5432,
  duration: '1 h 40 min',
  due: '2026-12-15',
};

describe('FactGuard', () => {
  const guard = new FactGuard(FACTS);

  it('accepts numbers, dates and people copied from the facts in any locale format', () => {
    expect(
      guard.problems([
        'p1 asks 150 EUR for a course that costs 0 EUR and completed it on 12/03/2026.',
        'Most of the 1,980 field changes, or 1.980 in Portugal, come from one cause.',
        'The rate is 87.54 %, about 88 %, and it takes 1 h 40 min, due 15/12/2026.',
        'One of 3 alternatives.',
      ]),
    ).toEqual([]);
  });

  it('rejects numbers, people and links that are not facts', () => {
    expect(guard.problems(['p1 and p2 asked 200 EUR, see https://example.org'])).toEqual(['200', 'p2', 'a link']);
  });

  it('reads a group of three digits after a separator as thousands', () => {
    expect(guard.problems(['2,000 people and 3.000 more.'])).toEqual(['2,000', '3.000']);
  });

  it('rejects a total the facts do not contain', () => {
    expect(guard.problems(['Together they cost 150 EUR and 1,981 changes.'])).toEqual(['1,981']);
  });
});
