const NUMBER_TOKEN = /\d+(?:[.,  ]\d+)*/g;
const SEPARATOR = /[.,  ]/;
const PSEUDONYM = /\bp\d{1,3}\b/g;
const LINK = /https?:\/\/|www\./i;
const FREE_COUNTS = new Set([0, 1, 2, 3]);
const TOLERANCE = 1e-6;
const ROUNDINGS = [1, 10, 100, 10000];
const THOUSANDS_GROUP = 3;

function readings(token: string): number[] {
  const parts = token.split(SEPARATOR);
  const whole = Number(parts.join(''));
  const decimals = parts.at(-1) ?? '';
  if (parts.length === 1 || decimals.length === THOUSANDS_GROUP) return [whole];
  return [whole, Number(`${parts.slice(0, -1).join('')}.${decimals}`)];
}

function numbersIn(text: string): string[] {
  return text.match(NUMBER_TOKEN) ?? [];
}

function collectStrings(value: unknown, into: string[]): string[] {
  if (typeof value === 'string') into.push(value);
  else if (typeof value === 'number') into.push(String(value));
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, into));
  else if (value !== null && typeof value === 'object') Object.values(value).forEach((item) => collectStrings(item, into));
  return into;
}

export class FactGuard {
  private readonly values: number[];
  private readonly pseudonyms: Set<string>;

  constructor(facts: unknown) {
    const texts = collectStrings(facts, []);
    this.values = texts.flatMap((text) => numbersIn(text).flatMap(readings));
    this.pseudonyms = new Set(texts.flatMap((text) => text.match(PSEUDONYM) ?? []));
  }

  problems(texts: readonly string[]): string[] {
    return texts.flatMap((text) => [...this.unknownNumbers(text), ...this.unknownPeople(text), ...(LINK.test(text) ? ['a link'] : [])]);
  }

  private unknownNumbers(text: string): string[] {
    return numbersIn(text.replace(PSEUDONYM, ' ')).filter((token) => !readings(token).some((value) => FREE_COUNTS.has(value) || this.isFact(value)));
  }

  private unknownPeople(text: string): string[] {
    return (text.match(PSEUDONYM) ?? []).filter((id) => !this.pseudonyms.has(id));
  }

  private isFact(value: number): boolean {
    return this.values.some((fact) => ROUNDINGS.some((scale) => Math.abs(Math.round(fact * scale) / scale - value) < TOLERANCE));
  }
}
