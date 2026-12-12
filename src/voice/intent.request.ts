import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const MAX_SPEECH_CHARACTERS = 500;
const MAX_OPTIONS = 80;
const MAX_OPTION_NAME_CHARACTERS = 120;

const IntentOptionSchema = z.object({
  id: z.string().regex(/^[a-z]\d{1,3}$/),
  name: z.string().trim().min(1).max(MAX_OPTION_NAME_CHARACTERS),
});

const IntentRequestSchema = z.object({
  speech: z.string().trim().min(1).max(MAX_SPEECH_CHARACTERS),
  options: z
    .array(IntentOptionSchema)
    .max(MAX_OPTIONS)
    .refine((options) => new Set(options.map((option) => option.id)).size === options.length),
});

export type IntentRequest = Readonly<z.infer<typeof IntentRequestSchema>>;

export type IntentAction = 'press' | 'fill' | 'ask' | 'none';

export interface IntentResponse {
  readonly action: IntentAction;
  readonly option: string | null;
  readonly text: string | null;
}

export function parseIntentRequest(body: unknown): IntentRequest {
  const parsed = IntentRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new BadRequestException(
      `speech must have 1 to ${MAX_SPEECH_CHARACTERS} characters and options at most ${MAX_OPTIONS} items with unique ids and names of 1 to ${MAX_OPTION_NAME_CHARACTERS} characters`,
    );
  }
  return parsed.data;
}
