import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface.js';
import { z } from 'zod';
import type { InsightKind } from './insight-kinds.js';
import type { InsightDocument } from './insight-model.client.js';
import { INSIGHT_LANGUAGES, type InsightLanguage } from './insight-schema.js';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

const DOCUMENT_TYPES: Readonly<Record<string, string>> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export const CERTIFICATE_UPLOAD: MulterOptions = {
  limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 1, parts: 2, fieldSize: 16 },
};

export interface UploadedDocument {
  readonly buffer: Buffer;
  readonly mimetype: string;
  readonly size: number;
}

export interface InsightRequest {
  readonly language: InsightLanguage;
  readonly facts: unknown;
}

export interface CertificateRequest {
  readonly language: InsightLanguage;
  readonly document: InsightDocument;
}

const LanguageSchema = z.object({ language: z.enum(INSIGHT_LANGUAGES) });

function languageOf(body: unknown): InsightLanguage {
  const parsed = LanguageSchema.safeParse(body ?? {});
  if (!parsed.success) throw new BadRequestException('language must be en, pt, es or fr');
  return parsed.data.language;
}

export function parseInsightRequest(kind: InsightKind, body: unknown): InsightRequest {
  const language = languageOf(body);
  const facts = kind.facts.safeParse((body as { facts?: unknown } | null)?.facts);
  if (!facts.success) throw new BadRequestException('facts do not match the insight');
  return { language, facts: facts.data };
}

export function parseCertificateRequest(file: UploadedDocument | undefined, body: unknown): CertificateRequest {
  if (file === undefined || file.size === 0) throw new BadRequestException('file is required and must not be empty');
  if (file.size > MAX_DOCUMENT_BYTES) throw new PayloadTooLargeException('file must be at most 10 MiB');
  const contentType = file.mimetype.split(';')[0]?.trim().toLowerCase() ?? '';
  const extension = DOCUMENT_TYPES[contentType];
  if (extension === undefined) throw new BadRequestException('file must be a PDF, PNG, JPEG or WebP document');
  return { language: languageOf(body), document: { name: `certificate.${extension}`, contentType, bytes: file.buffer } };
}
