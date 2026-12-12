import { z } from 'zod';

export const INSIGHT_LANGUAGES = ['en', 'pt', 'es', 'fr'] as const;

export type InsightLanguage = (typeof INSIGHT_LANGUAGES)[number];

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const text = (max: number) => z.string().trim().max(max);
export const filled = (max: number) => text(max).min(1);
export const isoDate = z.string().regex(ISO_DATE_PATTERN).refine(isRealDate);
export const courseId = filled(40);
export const pseudonym = z.string().regex(/^p\d{1,3}$/);
export const count = z.number().int().min(0).max(10_000_000);

export const factLine = z.object({ label: filled(120), value: filled(200) });

export const catalogueCourse = z.object({
  id: courseId,
  title: filled(300),
  provider: text(80).nullable(),
  category: text(80).nullable(),
  duration: text(40).nullable(),
});

export const catalogueSearchCourse = catalogueCourse.extend({
  cost: text(40).nullable().optional(),
  mandatory: z.enum(['due', 'overdue', 'completed']).nullable().optional(),
});

type JsonSchema = Readonly<Record<string, unknown>>;

export const json = {
  string: { type: 'string' } as JsonSchema,
  nullableString: { type: ['string', 'null'] } as JsonSchema,
  boolean: { type: 'boolean' } as JsonSchema,
  enumOf: (values: readonly string[], nullable = false): JsonSchema => ({ type: nullable ? ['string', 'null'] : 'string', enum: nullable ? [...values, null] : [...values] }),
  array: (items: JsonSchema): JsonSchema => ({ type: 'array', items }),
  object: (properties: Readonly<Record<string, JsonSchema>>): JsonSchema => ({
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  }),
};

export function unknownIds(picked: readonly string[], known: readonly string[]): string[] {
  const allowed = new Set(known);
  const seen = new Set<string>();
  return picked.filter((id) => {
    const problem = !allowed.has(id) || seen.has(id);
    seen.add(id);
    return problem;
  }).map((id) => `course ${id}`);
}
