import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { SETTINGS, type CoverSettings, type Settings } from '../platform/config/settings.js';
import { InsightFailure, insightFailureOf } from './insight-failure.js';

export const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_COVER_BASE64 = Math.ceil(MAX_COVER_BYTES / 3) * 4;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type CoverContentType = 'image/webp' | 'image/png' | 'image/jpeg';

export interface CoverImage {
  readonly contentType: CoverContentType;
  readonly bytes: Buffer;
}

const ImagesSchema = z.object({ data: z.array(z.object({ b64_json: z.string() })).min(1) });

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

function startsWith(bytes: Buffer, signature: Buffer, offset = 0): boolean {
  return bytes.length >= offset + signature.length && bytes.subarray(offset, offset + signature.length).equals(signature);
}

export function coverTypeOf(bytes: Buffer): CoverContentType | undefined {
  if (startsWith(bytes, Buffer.from('RIFF')) && startsWith(bytes, Buffer.from('WEBP'), 8)) return 'image/webp';
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(bytes, JPEG_SIGNATURE)) return 'image/jpeg';
  return undefined;
}

function decoded(encoded: string): CoverImage {
  if (encoded.length > MAX_COVER_BASE64 || !BASE64.test(encoded)) throw new InsightFailure('invalid_output');
  const bytes = Buffer.from(encoded, 'base64');
  const contentType = coverTypeOf(bytes);
  if (contentType === undefined || bytes.length > MAX_COVER_BYTES) throw new InsightFailure('invalid_output');
  return { contentType, bytes };
}

@Injectable()
export class CoverImageClient {
  private readonly baseUrl: string;
  private readonly cover: CoverSettings;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.baseUrl = settings.insights.baseUrl;
    this.cover = settings.insights.cover;
  }

  get model(): string {
    return this.cover.model;
  }

  async generate(apiKey: string, prompt: string): Promise<CoverImage> {
    const response = await this.post(apiKey, prompt);
    if (!response.ok) {
      await response.body?.cancel();
      throw new InsightFailure('failed', response.status);
    }
    const images = ImagesSchema.safeParse(await this.json(response));
    if (!images.success) throw new InsightFailure('invalid_output', response.status);
    return decoded(images.data.data[0]?.b64_json ?? '');
  }

  private async post(apiKey: string, prompt: string): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}/images/generations`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ model: this.cover.model, prompt, n: 1, size: '1536x1024', quality: 'medium', output_format: 'webp', output_compression: 75 }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.cover.timeoutMs),
      });
    } catch (error) {
      throw insightFailureOf(error);
    }
  }

  private async json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch (error) {
      throw insightFailureOf(error);
    }
  }
}
