import { ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Role, UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { errorClassOf } from '../platform/errors/error-class.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import type { LogFields } from '../platform/logging/log-fields.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { CoverImageClient, type CoverContentType } from './cover-image.client.js';
import { coverPrompt } from './cover-prompt.js';
import { parseCoverRequest } from './cover-request.js';
import { InsightFailure } from './insight-failure.js';
import { InsightLimiter } from './insight-limiter.js';

const COVER_ROLES: readonly Role[] = ['training'];

export interface GeneratedCover {
  readonly contentType: CoverContentType;
  readonly image: string;
}

@Injectable()
export class CoverService {
  private readonly apiKey: string | undefined;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    private readonly limiter: InsightLimiter,
    private readonly client: CoverImageClient,
    private readonly logger: StructuredLogger,
  ) {
    this.apiKey = settings.insights.apiKey;
  }

  async generate(user: UserContext, body: unknown): Promise<GeneratedCover> {
    if (!COVER_ROLES.includes(user.role)) throw new ForbiddenException('Cover generation is not available to the role');
    const course = parseCoverRequest(body);
    const elapsedMs = startStopwatch();
    const apiKey = this.apiKey;
    if (apiKey === undefined) {
      this.log('warn', { outcome: 'not_configured', durationMs: elapsedMs() });
      throw markLogged(new ServiceUnavailableException('Cover generation is not configured'));
    }
    await this.limiter.admitCover(user);
    try {
      const cover = await this.client.generate(apiKey, coverPrompt(course));
      this.log('info', { outcome: 'success', durationMs: elapsedMs(), status: 200, sizeBytes: cover.bytes.length });
      return { contentType: cover.contentType, image: cover.bytes.toString('base64') };
    } catch (error) {
      const failure = error instanceof InsightFailure ? error : undefined;
      this.log('error', {
        outcome: failure?.reason ?? 'failed',
        durationMs: elapsedMs(),
        status: failure?.status,
        errorClass: errorClassOf(failure?.cause ?? error),
      });
      throw markLogged(new ServiceUnavailableException('Cover generation is unavailable'));
    }
  }

  private log(level: 'info' | 'warn' | 'error', fields: LogFields): void {
    this.logger[level]('cover finished', { operation: 'cover.generate', dependency: 'openai', model: this.client.model, ...fields });
  }
}
