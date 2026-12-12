import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const MAX_SPEECH_CHARACTERS = 600;

const SpeechRequestSchema = z.object({
  text: z.string().trim().min(1).max(MAX_SPEECH_CHARACTERS),
  language: z.enum(['en', 'pt']),
});

export type SpeechRequest = Readonly<z.infer<typeof SpeechRequestSchema>>;

export type SpeechLanguage = SpeechRequest['language'];

export function parseSpeechRequest(body: unknown): SpeechRequest {
  const parsed = SpeechRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new BadRequestException(`text must have 1 to ${MAX_SPEECH_CHARACTERS} characters and language must be en or pt`);
  }
  return parsed.data;
}
