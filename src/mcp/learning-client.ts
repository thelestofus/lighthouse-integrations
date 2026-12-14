import { Inject, Injectable } from '@nestjs/common';
import { SETTINGS, type Settings } from '../platform/config/settings.js';

const TIMEOUT_MS = 10000;
const MAX_DETAIL = 300;

export type LearningOutcome = 'success' | 'rejected' | 'failed';

export interface LearningResult {
  readonly outcome: LearningOutcome;
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly data?: unknown;
}

export interface LearningCall {
  readonly path: string;
  readonly token: string;
  readonly body: unknown;
  readonly idempotencyKey?: string;
}

export type Method = 'GET' | 'POST' | 'PUT';

function problemOf(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object') return {};
  const { title, detail, type } = body as Record<string, unknown>;
  return {
    ...(type === 'https://lighthouse.local/problems/evidence-missing' || type === 'https://lighthouse.local/problems/evidence-corrupted' ? { type } : {}),
    ...(typeof title === 'string' ? { title: title.slice(0, MAX_DETAIL) } : {}),
    ...(typeof detail === 'string' ? { detail: detail.slice(0, MAX_DETAIL) } : {}),
  };
}

export async function sendJson(base: string, method: Method, call: LearningCall, timeoutMs = TIMEOUT_MS): Promise<LearningResult> {
  const response = await fetch(new URL(call.path, base), {
    method,
    headers: {
      Authorization: `Bearer ${call.token}`,
      Accept: 'application/json',
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
      ...(call.idempotencyKey ? { 'Idempotency-Key': call.idempotencyKey } : {}),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(call.body ?? {}) }),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return { outcome: 'success', status: response.status, body: { done: true }, data: body };
  const outcome: LearningOutcome = response.status >= 400 && response.status < 500 ? 'rejected' : 'failed';
  return { outcome, status: response.status, body: problemOf(body) };
}

@Injectable()
export class LearningClient {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  get configured(): boolean {
    return this.settings.ai.learningUrl !== undefined;
  }

  post(call: LearningCall): Promise<LearningResult> {
    return this.send('POST', call);
  }

  put(call: LearningCall): Promise<LearningResult> {
    return this.send('PUT', call);
  }

  get(path: string, token: string, timeoutMs?: number): Promise<LearningResult> {
    return this.send('GET', { path, token, body: undefined }, timeoutMs);
  }

  private async send(method: Method, call: LearningCall, timeoutMs?: number): Promise<LearningResult> {
    const base = this.settings.ai.learningUrl;
    if (base === undefined) return { outcome: 'failed', status: 0, body: { error: 'Actions are not configured' } };
    return sendJson(base, method, call, timeoutMs);
  }
}
