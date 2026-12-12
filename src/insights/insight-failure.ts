export type InsightFailureReason = 'failed' | 'timeout' | 'invalid_output';

export class InsightFailure extends Error {
  constructor(
    readonly reason: InsightFailureReason,
    readonly status?: number,
    cause?: unknown,
  ) {
    super(`Insight request ${reason}`, { cause });
  }
}

export function insightFailureOf(error: unknown): InsightFailure {
  if (error instanceof InsightFailure) return error;
  const timedOut = error instanceof Error && error.name === 'TimeoutError';
  return new InsightFailure(timedOut ? 'timeout' : 'failed', undefined, error);
}
