import { BadGatewayException, ForbiddenException, GatewayTimeoutException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { InvestigationSession } from '../mcp/investigation-session.js';
import { McpSessionStore } from '../mcp/mcp-session-store.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import { RateLimitedException } from '../platform/errors/rate-limited.exception.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { AnswerPlanner, type AnswerPlan } from './answer-planner.js';
import { answerDraft } from './answer-draft.js';
import { DataFreshness } from './data-freshness.js';
import { InvestigationLimiter } from './investigation-limiter.js';
import { progressOf, type InvestigationObserver } from './investigation-progress.js';
import type { InvestigationRequest } from './investigation.request.js';
import type { Answer, InvestigationResponse } from './investigation.types.js';

class InvestigationTimeout extends Error {}

@Injectable()
export class InvestigationService {
  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly limiter: InvestigationLimiter,
    private readonly sessions: McpSessionStore,
    private readonly planner: AnswerPlanner,
    private readonly freshness: DataFreshness,
    private readonly logger: StructuredLogger,
  ) {}

  async investigate(
    caller: UserContext,
    request: InvestigationRequest,
    observer?: InvestigationObserver,
    userToken?: string,
    cancellation?: AbortSignal,
  ): Promise<InvestigationResponse> {
    const elapsedMs = startStopwatch();
    const policy = request.policy;
    if (policy?.enabled === false) throw new ForbiddenException('Assistant disabled for this profile');
    const user = this.scopedTo(caller, request);
    const plan = this.planner.plan(user, request, userToken !== undefined);
    const investigationId = randomUUID();
    const permit = await this.admit(user, investigationId, plan, elapsedMs);
    let session: InvestigationSession | undefined;
    try {
      cancellation?.throwIfAborted();
      observer?.admitted();
      const opened = this.sessions.open(user, investigationId, policy, userToken);
      session = opened.session;
      if (observer !== undefined) session.onRecord((call) => observer.progress(progressOf(call, elapsedMs())));
      const answer = await this.answerWithDeadline(plan, request, session, opened.bearer, cancellation, observer);
      cancellation?.throwIfAborted();
      const response = await this.respond(plan, answer, user, session);
      cancellation?.throwIfAborted();
      this.logOutcome(plan, answer.refused ? 'refused' : 'answered', elapsedMs(), response);
      return response;
    } catch (error) {
      if (cancellation?.aborted) {
        this.logOutcome(plan, 'cancelled', elapsedMs(), undefined, session?.toolCalls.length);
        throw cancellation.reason;
      }
      const timedOut = error instanceof InvestigationTimeout;
      this.logOutcome(plan, timedOut ? 'timeout' : 'failed', elapsedMs(), undefined, session?.toolCalls.length, error);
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

  private scopedTo(user: UserContext, request: InvestigationRequest): UserContext {
    if (request.scenarioId === undefined || request.scenarioId === null) return user;
    if (user.role !== 'training') throw new ForbiddenException('Scenario selection is only available to Training');
    return { ...user, scenarioId: request.scenarioId };
  }

  private async admit(
    user: UserContext,
    investigationId: string,
    plan: AnswerPlan,
    elapsedMs: () => number,
  ) {
    try {
      return await this.limiter.acquire(user, investigationId, plan.answerer.mode === 'model');
    } catch (error) {
      this.logOutcome(plan, 'rate_limited', elapsedMs(), undefined, 0, error);
      throw error;
    }
  }

  private async answerWithDeadline(
    plan: AnswerPlan,
    request: InvestigationRequest,
    session: InvestigationSession,
    bearer: string,
    cancellation?: AbortSignal,
    observer?: InvestigationObserver,
  ): Promise<Answer> {
    const controller = new AbortController();
    const signal = cancellation ? AbortSignal.any([controller.signal, cancellation]) : controller.signal;
    const onSpeech = request.spoken ? (text: string) => {
      if (!signal.aborted) observer?.speech?.(text);
    } : undefined;
    const onText = observer?.delta && answerDraft(session, (text, charts) => {
      if (!signal.aborted) observer.delta?.(text, charts);
    });
    const timer = setTimeout(() => controller.abort(new InvestigationTimeout()), this.settings.ai.limits.timeoutMs);
    let onAbort: () => void;
    const deadline = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([
        plan.answerer.answer({
          question: request.question,
          history: request.history,
          session,
          bearer,
          signal,
          onText,
          onSpeech,
          actionTools: plan.actionTools,
          ...(plan.preview ? { preview: plan.preview } : {}),
          ...(plan.model === undefined ? {} : { model: plan.model }),
        }),
        deadline,
      ]);
    } finally {
      signal.removeEventListener('abort', onAbort!);
      clearTimeout(timer);
    }
  }

  private async respond(
    plan: AnswerPlan,
    answer: Answer,
    user: UserContext,
    session: InvestigationSession,
  ): Promise<InvestigationResponse> {
    return {
      investigationId: session.investigationId,
      mode: plan.answerer.mode,
      answer: answer.answer,
      ...(answer.speech ? { speech: answer.speech } : {}),
      evidence: answer.evidence,
      ...(session.ifcamSync ? { ifcamSync: session.ifcamSync } : {}),
      dataAsOf: session.allowsTool('run_sql') ? await this.freshness.read(user) : null,
      toolCalls: [...session.toolCalls],
      usage: answer.usage,
      ...(plan.route === undefined ? {} : { route: plan.route }),
      ...(answer.charts === undefined ? {} : { charts: answer.charts }),
      ...(answer.followUps === undefined ? {} : { followUps: answer.followUps }),
      ...(answer.proposal === undefined || (session.policy && !session.policy.skills.includes(answer.proposal.type)) ? {} : { proposal: answer.proposal }),
    };
  }

  private logOutcome(
    plan: AnswerPlan,
    outcome: string,
    durationMs: number,
    response?: InvestigationResponse,
    failedToolCalls = 0,
    error?: unknown,
  ): void {
    const log = outcome === 'failed' || outcome === 'timeout' ? 'error' : 'info';
    this.logger[log]('investigation finished', {
      operation: 'ai.investigation',
      model: plan.model?.model,
      mode: plan.answerer.mode,
      tier: plan.route?.tier,
      effort: plan.model?.effort,
      fastMode: this.settings.ai.fastMode ? plan.preview !== undefined : undefined,
      outcome,
      durationMs,
      toolCalls: response?.toolCalls.length ?? failedToolCalls,
      inputTokens: response?.usage?.inputTokens,
      cachedInputTokens: response?.usage?.cachedInputTokens,
      outputTokens: response?.usage?.outputTokens,
      reasoningOutputTokens: response?.usage?.reasoningOutputTokens,
      errorClass: error instanceof RateLimitedException || error === undefined ? undefined : errorName(error),
    });
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.constructor.name : typeof error;
}
