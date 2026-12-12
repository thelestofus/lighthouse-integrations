const COMBINING_MARKS = /\p{M}/gu;
const TOKEN = /[\p{L}\p{N}&]+/gu;
const NON_ALPHANUMERIC = /[^a-z0-9]/g;
const UPPERCASE_START = /^\p{Lu}/u;
const EXTRA_WINDOW_WORDS = 1;
const MAX_WINDOW_WORDS = 4;

export interface TermMatch {
  readonly term: string;
  readonly start: number;
  readonly end: number;
  readonly heard: string;
  readonly distance: number;
  readonly capitalized: boolean;
}

interface Token {
  readonly text: string;
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

interface Term {
  readonly canonical: string;
  readonly key: string;
  readonly words: number;
}

export function termKey(text: string): string {
  return text.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase().replace(NON_ALPHANUMERIC, '');
}

function tokensOf(text: string): Token[] {
  return [...text.matchAll(TOKEN)]
    .map((match) => ({ text: match[0], key: termKey(match[0]), start: match.index, end: match.index + match[0].length }))
    .filter((token) => token.key.length > 0);
}

export function allowedDistance(length: number): number {
  if (length <= 4) return 0;
  if (length === 5) return 1;
  return length <= 8 ? 2 : 3;
}

function editDistance(a: string, b: string): number {
  const width = b.length + 1;
  const cells = Array.from({ length: (a.length + 1) * width }, (_, index) => (index < width ? index : index % width === 0 ? index / width : 0));
  const at = (i: number, j: number): number => cells[i * width + j] ?? Number.MAX_SAFE_INTEGER;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = at(i - 1, j - 1) + (a[i - 1] === b[j - 1] ? 0 : 1);
      const transposed = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      const transposition = transposed ? at(i - 2, j - 2) + 1 : Number.MAX_SAFE_INTEGER;
      cells[i * width + j] = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, substitution, transposition);
    }
  }
  return at(a.length, b.length);
}

function termsOf(canonicals: readonly string[]): Term[] {
  const unique = new Map<string, Term>();
  for (const canonical of canonicals) {
    const key = termKey(canonical);
    if (key.length > 0 && !unique.has(key)) unique.set(key, { canonical, key, words: Math.max(1, tokensOf(canonical).length) });
  }
  return [...unique.values()];
}

function distanceTo(term: Term, key: string): number | undefined {
  const allowed = allowedDistance(term.key.length);
  if (key[0] !== term.key[0] || Math.abs(key.length - term.key.length) > allowed) return undefined;
  const distance = editDistance(key, term.key);
  return distance <= allowed ? distance : undefined;
}

function bestForWindow(terms: readonly Term[], window: readonly Token[]): TermMatch | undefined {
  const key = window.map((token) => token.key).join('');
  const scored = terms
    .filter((term) => window.length <= Math.min(MAX_WINDOW_WORDS, term.words + EXTRA_WINDOW_WORDS))
    .map((term) => ({ term, distance: distanceTo(term, key) }))
    .filter((entry): entry is { term: Term; distance: number } => entry.distance !== undefined)
    .sort((a, b) => a.distance - b.distance);
  const [best, second] = scored;
  if (best === undefined || (second !== undefined && second.distance === best.distance)) return undefined;
  const first = window[0];
  const last = window[window.length - 1];
  if (first === undefined || last === undefined) return undefined;
  return {
    term: best.term.canonical,
    start: first.start,
    end: last.end,
    heard: window.map((token) => token.text).join(' '),
    distance: best.distance,
    capitalized: window.every((token) => UPPERCASE_START.test(token.text)),
  };
}

function overlaps(match: TermMatch, chosen: readonly TermMatch[]): boolean {
  return chosen.some((other) => match.start < other.end && other.start < match.end);
}

export function findTerms(text: string, canonicals: readonly string[]): TermMatch[] {
  const terms = termsOf(canonicals);
  const tokens = tokensOf(text);
  const candidates: TermMatch[] = [];
  for (let start = 0; start < tokens.length; start += 1) {
    for (let size = 1; size <= MAX_WINDOW_WORDS && start + size <= tokens.length; size += 1) {
      const match = bestForWindow(terms, tokens.slice(start, start + size));
      if (match !== undefined) candidates.push(match);
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.end - a.start - (b.end - b.start) || a.start - b.start);
  const chosen: TermMatch[] = [];
  for (const candidate of candidates) {
    if (!overlaps(candidate, chosen)) chosen.push(candidate);
  }
  return chosen.sort((a, b) => a.start - b.start);
}

export function closestTerm(text: string, canonicals: readonly string[]): TermMatch | undefined {
  const matches = findTerms(text, canonicals);
  const best = Math.min(...matches.map((match) => match.distance));
  const closest = matches.filter((match) => match.distance === best);
  const named = new Set(closest.map((match) => match.term));
  return named.size === 1 ? closest[0] : undefined;
}

export function replaceTerms(text: string, matches: readonly TermMatch[]): string {
  return [...matches]
    .sort((a, b) => b.start - a.start)
    .reduce((result, match) => `${result.slice(0, match.start)}${match.term}${result.slice(match.end)}`, text);
}
