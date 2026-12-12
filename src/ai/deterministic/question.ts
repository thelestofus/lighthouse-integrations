const COMBINING_MARKS = /\p{M}/gu;
const WORD_SEPARATORS = /[^a-z0-9]+/;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

function normalize(text: string): string {
  return text.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase();
}

export class Question {
  readonly text: string;
  private readonly words: string[];

  constructor(readonly original: string) {
    this.text = normalize(original);
    this.words = this.text.split(WORD_SEPARATORS).filter((word) => word.length > 0);
  }

  hasStem(...stems: string[]): boolean {
    return this.words.some((word) => stems.some((stem) => word.startsWith(stem)));
  }

  hasWord(...exact: string[]): boolean {
    return this.words.some((word) => exact.includes(word));
  }

  hasPhrase(...phrases: string[]): boolean {
    return phrases.some((phrase) => this.text.includes(phrase));
  }

  emails(): string[] {
    return (this.original.match(EMAIL) ?? []).map((email) => email.toLowerCase());
  }
}
