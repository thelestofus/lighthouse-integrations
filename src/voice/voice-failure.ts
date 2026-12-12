export { errorClassOf } from '../platform/errors/error-class.js';

export class VoiceFailure extends Error {
  constructor(
    readonly reason: 'rejected' | 'failed' | 'timeout',
    readonly status?: number,
    cause?: unknown,
  ) {
    super(`Voice request ${reason}`, { cause });
  }
}

export function voiceFailureOf(error: unknown): VoiceFailure {
  if (error instanceof VoiceFailure) return error;
  const timedOut = error instanceof Error && error.name === 'TimeoutError';
  return new VoiceFailure(timedOut ? 'timeout' : 'failed', undefined, error);
}
