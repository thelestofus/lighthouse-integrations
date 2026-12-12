import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface.js';
import { z } from 'zod';

export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
export const MAX_VOCABULARY_CHARACTERS = 1000;
const MAX_FIELD_BYTES = 4096;

export const AUDIO_EXTENSIONS = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
} as const;

export type AudioType = keyof typeof AUDIO_EXTENSIONS;

export const TRANSCRIPTION_UPLOAD: MulterOptions = {
  limits: { fileSize: MAX_AUDIO_BYTES, files: 1, fields: 2, parts: 3, fieldSize: MAX_FIELD_BYTES },
};

export interface UploadedAudio {
  readonly buffer: Buffer;
  readonly mimetype: string;
  readonly size: number;
}

const FieldsSchema = z.object({
  language: z.enum(['en', 'pt', 'es', 'fr', 'auto']),
  vocabulary: z.string().trim().max(MAX_VOCABULARY_CHARACTERS).optional(),
});

export type TranscriptionLanguage = z.infer<typeof FieldsSchema>['language'];

export interface TranscriptionRequest {
  readonly audio: Buffer;
  readonly contentType: AudioType;
  readonly language: TranscriptionLanguage;
  readonly vocabulary?: string;
}

function audioTypeOf(mimetype: string): AudioType | undefined {
  const type = mimetype.split(';')[0]?.trim().toLowerCase() ?? '';
  return Object.hasOwn(AUDIO_EXTENSIONS, type) ? (type as AudioType) : undefined;
}

export function parseTranscriptionRequest(audio: UploadedAudio | undefined, body: unknown): TranscriptionRequest {
  if (audio === undefined || audio.size === 0) {
    throw new BadRequestException('audio is required and must not be empty');
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    throw new PayloadTooLargeException('audio must be at most 2 MiB');
  }
  const contentType = audioTypeOf(audio.mimetype);
  if (contentType === undefined) {
    throw new BadRequestException('audio must be webm, ogg, mp4, mpeg or wav');
  }
  const fields = FieldsSchema.safeParse(body ?? {});
  if (!fields.success) {
    throw new BadRequestException('language must be en, pt, es, fr or auto and vocabulary at most 1000 characters');
  }
  const vocabulary = fields.data.vocabulary;
  return {
    audio: audio.buffer,
    contentType,
    language: fields.data.language,
    ...(vocabulary ? { vocabulary } : {}),
  };
}
