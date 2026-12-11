import { BadGatewayException, GatewayTimeoutException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { InvestigationSession } from '../mcp/investigation-session.js';
import { McpSessionStore } from '../mcp/mcp-session-store.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import { RateLimitedException } from '../platform/errors/rate-limited.exception.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { DataFreshness } from './data-freshness.js';
import { DeterministicAnswerer } from './deterministic/deterministic-answerer.js';
import { InvestigationLimiter } from './investigation-limiter.js';
import type { InvestigationRequest } from './investigation.request.js';
import type {
  Answer,
  InvestigationAnswerer,
  InvestigationResponse,
} from './investigation.types.js';
import { ModelAnswerer } from './model-answerer.js';

class InvestigationTimeout extends Error {}

@Injectable()
export class InvestigationService {
  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly limiter: InvestigationLimiter,
    private readonly sessions: McpSessionStore,
    private readonly deterministic: DeterministicAnswerer,
    private readonly model: ModelAnswerer,
    private readonly freshness: DataFreshness,
    private readonly logger: StructuredLogger,
  ) {}

  async investigate(user: UserContext, request: InvestigationRequest): Promise<InvestigationResponse> {
    const elapsedMs = startStopwatch();
    const answerer = this.settings.ai.apiKey ? this.model : this.deterministic;
    const investigationId = randomUUID();
    const permit = await this.admit(user, investigationId, answerer, elapsedMs);
    let session: InvestigationSession | undefined;
    try {
      const opened = this.sessions.open(user, investigationId);
      session = opened.session;
      const answer = await this.answerWithDeadline(answerer, request.question, session, opened.bearer);
      const response = await this.respond(answerer, answer, user, session);
      this.logOutcome(answerer, answer.refused ? 'refused' : 'answered', elapsedMs(), response);
      return response;
    } catch (error) {
      const timedOut = error instanceof InvestigationTimeout;
      this.logOutcome(answerer, timedOut ? 'timeout' : 'failed', elapsedMs(), undefined, session?.toolCalls.length, error);
      throw markLogged(
        timedOut
          ? new GatewayTimeoutException('The investigation exceeded the time limit')
          : new BadGatewayException('The investigation could not be completed'),
      );
    } finally {
      if (session !== undefined) this.sessions.close(session);
      await permit.release();
    }
  }

  private async admit(
    user: UserContext,
    investigationId: string,
    answerer: InvestigationAnswerer,
    elapsedMs: () => number,
  ) {
    try {
      return await this.limiter.acquire(user, investigationId, answerer.mode === 'model');
    } catch (error) {
      this.logOutcome(answerer, 'rate_limited', elapsedMs(), undefined, 0, error);
      throw error;
    }
  }

  private async answerWithDeadline(
    answerer: InvestigationAnswerer,
    question: string,
    session: InvestigationSession,
    bearer: string,
  ): Promise<Answer> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new InvestigationTimeout());
      }, this.settings.ai.limits.timeoutMs);
    });
    try {
      return await Promise.race([
        answerer.answer({ question, session, bearer, signal: controller.signal }),
        deadline,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async respond(
    answerer: InvestigationAnswerer,
    answer: Answer,
    user: UserContext,
    session: InvestigationSession,
  ): Promise<InvestigationResponse> {
    return {
      investigationId: session.investigationId,
      mode: answerer.mode,
      answer: answer.answer,
      evidence: answer.evidence,
      dataAsOf: await this.freshness.read(user),
      toolCalls: [...session.toolCalls],
      usage: answer.usage,
      ...(answer.proposal === undefined ? {} : { proposal: answer.proposal }),
    };
  }

  private logOutcome(
    answerer: InvestigationAnswerer,
    outcome: string,
    durationMs: number,
    response?: InvestigationResponse,
    failedToolCalls = 0,
    error?: unknown,
  ): void {
    const log = outcome === 'failed' || outcome === 'timeout' ? 'error' : 'info';
    this.logger[log]('investigation finished', {
      operation: 'ai.investigation',
      mode: answerer.mode,
      ...(answerer.mode === 'model' ? { model: this.settings.ai.model } : {}),
      outcome,
      durationMs,
      toolCalls: response?.toolCalls.length ?? failedToolCalls,
      inputTokens: response?.usage?.inputTokens,
      outputTokens: response?.usage?.outputTokens,
      errorClass: error instanceof RateLimitedException || error === undefined ? undefined : errorName(error),
    });
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.constructor.name : typeof error;
}
