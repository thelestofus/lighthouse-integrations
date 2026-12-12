import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { ModelRoute } from '../platform/config/model-routes.js';
import { SETTINGS, type InsightSettings, type Settings } from '../platform/config/settings.js';
import { InsightFailure, insightFailureOf } from './insight-failure.js';

export interface InsightDocument {
  readonly name: string;
  readonly contentType: string;
  readonly bytes: Buffer;
}

export interface ModelCall {
  readonly route: ModelRoute;
  readonly system: string;
  readonly user: string;
  readonly schemaName: string;
  readonly schema: Readonly<Record<string, unknown>>;
  readonly document?: InsightDocument;
}

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable(), refusal: z.string().nullish() }) })).min(1),
});

function documentPart(document: InsightDocument): Record<string, unknown> {
  const data = `data:${document.contentType};base64,${document.bytes.toString('base64')}`;
  return document.contentType === 'application/pdf'
    ? { type: 'file', file: { filename: document.name, file_data: data } }
    : { type: 'image_url', image_url: { url: data } };
}

function userContent(call: ModelCall): string | Record<string, unknown>[] {
  return call.document === undefined ? call.user : [{ type: 'text', text: call.user }, documentPart(call.document)];
}

function parsedJson(content: string | null): unknown {
  if (content === null) throw new InsightFailure('invalid_output');
  try {
    return JSON.parse(content);
  } catch (error) {
    throw new InsightFailure('invalid_output', undefined, error);
  }
}

@Injectable()
export class InsightModelClient {
  private readonly insights: InsightSettings;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.insights = settings.insights;
  }

  async complete(apiKey: string, call: ModelCall): Promise<unknown> {
    const response = await this.post(apiKey, call);
    if (!response.ok) {
      await response.body?.cancel();
      throw new InsightFailure('failed', response.status);
    }
    const completion = CompletionSchema.safeParse(await this.json(response));
    if (!completion.success) throw new InsightFailure('invalid_output', response.status);
    const message = completion.data.choices[0]?.message;
    if (message?.refusal) throw new InsightFailure('invalid_output', response.status);
    return parsedJson(message?.content ?? null);
  }

  private async post(apiKey: string, call: ModelCall): Promise<Response> {
    try {
      return await fetch(`${this.insights.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          model: call.route.model,
          reasoning_effort: call.route.effort,
          response_format: { type: 'json_schema', json_schema: { name: call.schemaName, strict: true, schema: call.schema } },
          messages: [
            { role: 'system', content: call.system },
            { role: 'user', content: userContent(call) },
          ],
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.insights.timeoutMs),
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
