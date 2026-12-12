import { findTerms, replaceTerms, termKey } from '../platform/text/term-matcher.js';
import { MAX_VOCABULARY_CHARACTERS } from './transcription.request.js';

const SEPARATOR = ', ';
const MIN_ECHO_PIECES = 2;

export interface RevisedTranscript {
  readonly text: string;
  readonly corrections: number;
  readonly echoed: boolean;
}

function keysOf(list: string): string[] {
  return list
    .split(',')
    .map(termKey)
    .filter((key) => key.length > 0);
}

export function promptWith(vocabulary: string | undefined, terms: readonly string[]): string | undefined {
  const known = new Set(keysOf(vocabulary ?? ''));
  const prompt = terms
    .filter((term) => !known.has(termKey(term)))
    .reduce((current, term) => {
      const next = current === '' ? term : `${current}${SEPARATOR}${term}`;
      return next.length <= MAX_VOCABULARY_CHARACTERS ? next : current;
    }, vocabulary ?? '');
  return prompt === '' ? undefined : prompt;
}

function echoesPrompt(text: string, prompt: string, terms: readonly string[]): boolean {
  const known = new Set(keysOf(prompt));
  const added = new Set(terms.map(termKey));
  const pieces = keysOf(text);
  return pieces.length >= MIN_ECHO_PIECES && pieces.every((piece) => known.has(piece)) && pieces.some((piece) => added.has(piece));
}

export function reviseTranscript(text: string, terms: readonly string[], prompt: string | undefined): RevisedTranscript {
  const matches = findTerms(text, terms).filter((match) => match.distance === 0 || match.capitalized);
  const corrected = replaceTerms(text, matches);
  const corrections = matches.filter((match) => text.slice(match.start, match.end) !== match.term).length;
  const echoed = prompt !== undefined && echoesPrompt(corrected, prompt, terms);
  return { text: echoed ? '' : corrected, corrections, echoed };
}
