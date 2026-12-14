import { HttpException, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { CHART_TOOL } from '../mcp/charts/chart-spec.js';
import type { Chart } from '../mcp/charts/chart-spec.js';
import type { ToolCallRecord } from '../mcp/investigation-session.js';
import { REPORT_TOOL } from '../reports/report-tool.js';
import type { InvestigationResponse } from './investigation.types.js';

export const NDJSON_CONTENT_TYPE = 'application/x-ndjson';

const ACTIVITIES = ['list_views', 'describe_view', 'run_sql', CHART_TOOL, REPORT_TOOL, 'review_certification_files', 'get_ifcam_sync', 'run_ifcam_sync'] as const;
const OUTCOMES = ['success', 'rejected', 'failed'] as const;

export type ProgressActivity = (typeof ACTIVITIES)[number] | 'other';
export type ProgressOutcome = (typeof OUTCOMES)[number];

export interface ProgressEvent {
  readonly type: 'progress';
  readonly activity: ProgressActivity;
  readonly outcome: ProgressOutcome;
  readonly elapsedMs: number;
}

export interface InvestigationObserver {
  speech?(text: string): void;
  delta?(text: string, charts?: readonly Chart[]): void;
  admitted(): void;
  progress(event: ProgressEvent): void;
}

function oneOf<T extends string>(allowed: readonly T[], value: string): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

export function progressOf(call: ToolCallRecord, elapsedMs: number): ProgressEvent {
  return {
    type: 'progress',
    activity: oneOf(ACTIVITIES, call.tool) ?? 'other',
    outcome: oneOf(OUTCOMES, call.outcome) ?? 'failed',
    elapsedMs,
  };
}

export function failureStatusOf(error: unknown): number {
  return error instanceof HttpException ? error.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
}

export class NdjsonStream implements InvestigationObserver {
  private started = false;

  constructor(private readonly response: Response) {}

  get isOpen(): boolean {
    return this.started;
  }

  admitted(): void {
    this.started = true;
    this.response.status(HttpStatus.OK);
    this.response.setHeader('Content-Type', NDJSON_CONTENT_TYPE);
    this.response.setHeader('Cache-Control', 'no-store');
    this.response.setHeader('X-Accel-Buffering', 'no');
    this.response.flushHeaders();
  }

  progress(event: ProgressEvent): void {
    this.line(event);
  }

  speech(text: string): void {
    this.line({ type: 'speech', text });
  }

  delta(text: string, charts?: readonly Chart[]): void {
    this.line({ type: 'delta', text, charts });
  }

  answer(answer: InvestigationResponse): void {
    this.line({ type: 'answer', ...answer });
    this.response.end();
  }

  cancelled(): void {
    if (!this.started) this.admitted();
    this.line({ type: 'cancelled' });
    this.response.end();
  }

  failure(status: number): void {
    this.line({ type: 'error', status });
    this.response.end();
  }

  private line(value: object): void {
    if (!this.response.destroyed && !this.response.writableEnded) this.response.write(`${JSON.stringify(value)}\n`);
  }
}
