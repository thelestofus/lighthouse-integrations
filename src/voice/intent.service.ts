import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings, type VoiceSettings } from '../platform/config/settings.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import type { LogFields } from '../platform/logging/log-fields.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { IntentClient } from './intent.client.js';
import type { IntentRequest, IntentResponse } from './intent.request.js';
import { errorClassOf, VoiceFailure } from './voice-failure.js';
import { VoiceLimiter } from './voice-limiter.js';

const NO_ACTION: IntentResponse = { action: 'none', option: null, text: null };

@Injectable()
export class IntentService {
  private readonly voice: VoiceSettings;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    private readonly limiter: VoiceLimiter,
    private readonly client: IntentClient,
    private readonly logger: StructuredLogger,
  ) {
    this.voice = settings.voice;
  }

  async resolve(user: UserContext, request: IntentRequest): Promise<IntentResponse> {
    const elapsedMs = startStopwatch();
    const apiKey = this.voice.apiKey;
    if (apiKey === undefined) {
      this.log('warn', request, { outcome: 'not_configured', durationMs: elapsedMs() });
      throw markLogged(new ServiceUnavailableException('Voice intent is not configured'));
    }
    await this.admit(user, request, elapsedMs);
    let intent: IntentResponse | undefined;
    try {
      intent = await this.client.resolve(apiKey, request);
    } catch (error) {
      throw this.failed(request, error, elapsedMs());
    }
    if (intent === undefined) {
      this.log('warn', request, { outcome: 'invalid_model_output', durationMs: elapsedMs(), status: 200, action: NO_ACTION.action });
      return NO_ACTION;
    }
    this.log('info', request, { outcome: 'success', durationMs: elapsedMs(), status: 200, action: intent.action });
    return intent;
  }

  private async admit(user: UserContext, request: IntentRequest, elapsedMs: () => number): Promise<void> {
    try {
      await this.limiter.admit(user, 'intent');
    } catch (error) {
      this.log('info', request, { outcome: 'rate_limited', durationMs: elapsedMs() });
      throw error;
    }
  }

  private failed(request: IntentRequest, error: unknown, durationMs: number): Error {
    const failure = error instanceof VoiceFailure ? error : undefined;
    this.log('error', request, {
      outcome: failure?.reason ?? 'failed',
      durationMs,
      status: failure?.status,
      errorClass: errorClassOf(failure?.cause ?? error),
    });
    return markLogged(new ServiceUnavailableException('Voice intent is unavailable'));
  }

  private log(level: 'info' | 'warn' | 'error', request: IntentRequest, fields: LogFields): void {
    this.logger[level]('voice intent finished', {
      operation: 'voice.intent',
      dependency: 'openai',
      model: this.voice.intent.model,
      optionCount: request.options.length,
      inputCharacters: request.speech.length,
      ...fields,
    });
  }
}
