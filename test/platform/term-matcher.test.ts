import { describe, expect, it } from 'vitest';
import { allowedDistance, closestTerm, findTerms, replaceTerms } from '../../src/platform/text/term-matcher.js';

const UNITS = ['AZQORE', 'CACIB', 'CACEIS', 'CAPS', 'CALF', 'CAA', 'LCL', 'CAPF&M', 'Corporate Services', 'One Shot', 'Business Development'];

function corrected(text: string): string {
  return replaceTerms(text, findTerms(text, UNITS));
}

describe('term matcher', () => {
  it('scales the tolerated edits with the length of the term', () => {
    expect([3, 4, 5, 6, 8, 9, 20].map(allowedDistance)).toEqual([0, 0, 1, 2, 2, 3, 3]);
  });

  it.each([
    ['Quem da AZQIRP está atrasado?', 'Quem da AZQORE está atrasado?'],
    ['Who in Azcore is at risk?', 'Who in AZQORE is at risk?'],
    ['Pessoas da As Core', 'Pessoas da AZQORE'],
    ['people of cacieb', 'people of CACIB'],
    ['quem da lcl', 'quem da LCL'],
    ['people of capf&m and corporate servises', 'people of CAPF&M and Corporate Services'],
    ['Pessoas da One-Shot', 'Pessoas da One Shot'],
  ])('replaces %s with the canonical name', (heard, expected) => {
    expect(corrected(heard)).toBe(expected);
  });

  it.each([
    'call the team of half the people',
    'casa caso cada caps',
    'quem esta em risco na LCX',
    'Who is overdue?',
  ])('keeps %s apart from exact names', (text) => {
    expect(findTerms(text, UNITS).filter((match) => match.distance > 0)).toEqual([]);
  });

  it('never accepts edits on names of four letters or less', () => {
    expect(findTerms('CAPZ LCK CAB', UNITS)).toEqual([]);
  });

  it('reports what was heard, the distance and whether every word was capitalized', () => {
    expect(findTerms('Quem da AZQIRP e da cacib', UNITS)).toEqual([
      { term: 'AZQORE', start: 8, end: 14, heard: 'AZQIRP', distance: 2, capitalized: true },
      { term: 'CACIB', start: 20, end: 25, heard: 'cacib', distance: 0, capitalized: false },
    ]);
  });

  it('drops a word that is as close to two names', () => {
    expect(findTerms('CACIX', ['CACIB', 'CACIS'])).toEqual([]);
    expect(findTerms('CACEB', ['CACIB', 'CACEIS']).map((match) => match.term)).toEqual(['CACIB']);
  });

  it('picks the single closest name of a question and nothing when two names are as close', () => {
    expect(closestTerm('quem da AZQIRP esta na BU', UNITS)?.term).toBe('AZQORE');
    expect(closestTerm('quem da LCL e da CACIB', UNITS)).toBeUndefined();
    expect(closestTerm('quem esta atrasado', UNITS)).toBeUndefined();
    expect(closestTerm('people of LCL, the CACEB team', UNITS)?.term).toBe('LCL');
  });
});
