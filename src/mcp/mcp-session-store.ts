import type { RolePolicy } from '../ai/role-policy.js';
import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { CLOCK, type Clock } from '../platform/time/clock.js';
import { InvestigationSession } from './investigation-session.js';

export const SESSION_TTL_MS = 5 * 60 * 1000;
const TOKEN_BYTES = 32;

export interface OpenedSession {
  readonly session: InvestigationSession;
  readonly bearer: string;
}

function fingerprint(bearer: string): string {
  return createHash('sha256').update(bearer).digest('hex');
}

@Injectable()
export class McpSessionStore {
  private readonly sessions = new Map<string, InvestigationSession>();

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  open(user: UserContext, investigationId: string, policy?: RolePolicy, userToken?: string): OpenedSession {
    this.evictExpired();
    const bearer = randomBytes(TOKEN_BYTES).toString('base64url');
    const session = new InvestigationSession(
      investigationId,
      user,
      this.clock.now().getTime() + SESSION_TTL_MS,
      this.settings.ai.limits.maxToolCalls,
      policy,
      userToken,
    );
    this.sessions.set(fingerprint(bearer), session);
    return { session, bearer };
  }

  find(bearer: string): InvestigationSession | undefined {
    const session = this.sessions.get(fingerprint(bearer));
    if (session === undefined || session.expiresAt <= this.clock.now().getTime()) return undefined;
    return session;
  }

  close(session: InvestigationSession): void {
    session.close();
    for (const [key, candidate] of this.sessions) {
      if (candidate === session) this.sessions.delete(key);
    }
  }

  private evictExpired(): void {
    const now = this.clock.now().getTime();
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key);
    }
  }
}
