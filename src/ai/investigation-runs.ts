import { ConflictException, Injectable } from '@nestjs/common';
import type { UserContext } from '../platform/auth/user-context.js';
import { CorrelationContext } from '../platform/correlation/correlation-context.js';

const EARLY_CANCEL_MS = 15_000;
const MAX_PENDING_CANCELLATIONS = 1024;

interface ActiveRun {
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

function keyOf(user: UserContext, requestId: string): string {
  return JSON.stringify([user.subject, user.role, requestId]);
}

export class InvestigationCancelled extends Error {}

@Injectable()
export class InvestigationRuns {
  private readonly active = new Map<string, ActiveRun>();
  private readonly pending = new Map<string, number>();

  async run<T>(user: UserContext, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const key = keyOf(user, CorrelationContext.current() ?? crypto.randomUUID());
    if (this.active.has(key)) throw new ConflictException('Investigation already running');
    if ((this.pending.get(key) ?? 0) > Date.now()) throw new InvestigationCancelled();
    const controller = new AbortController();
    const result = work(controller.signal);
    this.active.set(key, { controller, done: result.then(() => undefined, () => undefined) });
    try {
      return await result;
    } finally {
      this.active.delete(key);
    }
  }

  async cancel(user: UserContext, requestId: string): Promise<void> {
    const key = keyOf(user, requestId);
    const run = this.active.get(key);
    if (run) {
      run.controller.abort(new InvestigationCancelled());
      await run.done;
      return;
    }
    const now = Date.now();
    for (const [id, expires] of this.pending) {
      if (expires > now && this.pending.size < MAX_PENDING_CANCELLATIONS) break;
      this.pending.delete(id);
    }
    this.pending.delete(key);
    this.pending.set(key, now + EARLY_CANCEL_MS);
  }
}
