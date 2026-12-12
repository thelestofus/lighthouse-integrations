import { ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { z } from 'zod';
import type { UserContext } from '../platform/auth/user-context.js';
import type { ModelRoutes, ModelTier } from '../platform/config/model-routes.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { errorClassOf } from '../platform/errors/error-class.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import type { LogFields } from '../platform/logging/log-fields.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { FactGuard } from './fact-guard.js';
import { InsightFailure } from './insight-failure.js';
import { CERTIFICATE_READING, CERTIFICATE_READING_ROLES, INSIGHT_KINDS, type CertificateReading, type InsightKind } from './insight-kinds.js';
import { InsightLimiter } from './insight-limiter.js';
import { InsightModelClient, type ModelCall } from './insight-model.client.js';
import { correction, factsMessage, insightPrompt } from './insight-prompt.js';
import { parseInsightRequest, type CertificateRequest } from './insight-request.js';

const MAX_ATTEMPTS = 2;
const CERTIFICATE_KIND = 'certificate-reading';

interface Generation<R> {
  readonly kind: string;
  readonly tier: ModelTier;
  readonly call: ModelCall;
  readonly result: z.ZodType<R>;
  readonly problems: (result: R) => readonly string[];
  readonly fields: LogFields;
}

@Injectable()
export class InsightService {
  private readonly apiKey: string | undefined;
  private readonly routes: ModelRoutes;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    private readonly limiter: InsightLimiter,
    private readonly client: InsightModelClient,
    private readonly logger: StructuredLogger,
  ) {
    this.apiKey = settings.insights.apiKey;
    this.routes = settings.ai.routes;
  }

  async generate(user: UserContext, kindName: string, body: unknown): Promise<unknown> {
    const kind = this.kindOf(kindName);
    this.authorize(user, kind.roles);
    const request = parseInsightRequest(kind, body);
    const guard = new FactGuard(request.facts);
    return this.run(user, {
      kind: kindName,
      tier: kind.tier,
      call: this.call(kind.tier, kind.task, request.language, kind.schema, factsMessage(request.facts)),
      result: kind.result,
      problems: (result) => [...kind.check(result, request.facts), ...guard.problems(kind.texts(result))],
      fields: { language: request.language },
    });
  }

  async readCertificate(user: UserContext, request: CertificateRequest): Promise<CertificateReading> {
    this.authorize(user, CERTIFICATE_READING_ROLES);
    const { tier, task, schema, result } = CERTIFICATE_READING;
    return this.run(user, {
      kind: CERTIFICATE_KIND,
      tier,
      call: { ...this.call(tier, task, request.language, schema, 'Read the attached certificate.'), document: request.document },
      result,
      problems: () => [],
      fields: { language: request.language, sizeBytes: request.document.bytes.length },
    });
  }

  private kindOf(kindName: string): InsightKind {
    const kind = Object.hasOwn(INSIGHT_KINDS, kindName) ? INSIGHT_KINDS[kindName] : undefined;
    if (kind === undefined) throw new NotFoundException('Unknown insight');
    return kind;
  }

  private authorize(user: UserContext, roles: readonly string[]): void {
    if (!roles.includes(user.role)) throw new ForbiddenException('This insight is not available to the role');
  }

  private call(tier: ModelTier, task: string, language: CertificateRequest['language'], schema: Readonly<Record<string, unknown>>, user: string): ModelCall {
    return { route: this.routes[tier], system: insightPrompt(task, language), user, schemaName: 'insight', schema };
  }

  private async run<R>(user: UserContext, generation: Generation<R>): Promise<R> {
    const elapsedMs = startStopwatch();
    const apiKey = this.apiKey;
    if (apiKey === undefined) {
      this.log('warn', generation, { outcome: 'not_configured', durationMs: elapsedMs() });
      throw markLogged(new ServiceUnavailableException('Insights are not configured'));
    }
    await this.limiter.admit(user);
    let problems: readonly string[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const call = attempt === 1 ? generation.call : { ...generation.call, user: correction(generation.call.user, problems) };
      let parsed: z.ZodSafeParseResult<R>;
      try {
        parsed = generation.result.safeParse(await this.client.complete(apiKey, call));
      } catch (error) {
        if (error instanceof InsightFailure && error.reason === 'invalid_output') {
          problems = ['an answer in the wrong format'];
          continue;
        }
        throw this.failed(generation, error, elapsedMs(), attempt);
      }
      problems = parsed.success ? generation.problems(parsed.data) : ['an answer in the wrong format'];
      if (parsed.success && problems.length === 0) {
        this.log('info', generation, { outcome: 'success', durationMs: elapsedMs(), attempts: attempt, status: 200 });
        return parsed.data;
      }
    }
    this.log('warn', generation, { outcome: 'invalid_model_output', durationMs: elapsedMs(), attempts: MAX_ATTEMPTS, count: problems.length });
    throw markLogged(new ServiceUnavailableException('The insight could not be checked against the facts'));
  }

  private failed<R>(generation: Generation<R>, error: unknown, durationMs: number, attempts: number): Error {
    const failure = error instanceof InsightFailure ? error : undefined;
    this.log('error', generation, {
      outcome: failure?.reason ?? 'failed',
      durationMs,
      attempts,
      status: failure?.status,
      errorClass: errorClassOf(failure?.cause ?? error),
    });
    return markLogged(new ServiceUnavailableException('Insights are unavailable'));
  }

  private log<R>(level: 'info' | 'warn' | 'error', generation: Generation<R>, fields: LogFields): void {
    const route = this.routes[generation.tier];
    this.logger[level]('insight finished', {
      operation: 'insight.generate',
      dependency: 'openai',
      kind: generation.kind,
      tier: generation.tier,
      model: route.model,
      effort: route.effort,
      ...generation.fields,
      ...fields,
    });
  }
}
