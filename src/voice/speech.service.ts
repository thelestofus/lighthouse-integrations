import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings, type VoiceSettings } from '../platform/config/settings.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import type { LogFields } from '../platform/logging/log-fields.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { SpeechClient } from './speech.client.js';
import type { SpeechRequest } from './speech.request.js';
import { errorClassOf, VoiceFailure } from './voice-failure.js';
import { VoiceLimiter } from './voice-limiter.js';

@Injectable()
export class SpeechService {
  private readonly voice: VoiceSettings;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    private readonly limiter: VoiceLimiter,
    private readonly client: SpeechClient,
    private readonly logger: StructuredLogger,
  ) {
    this.voice = settings.voice;
  }

  async speak(user: UserContext, request: SpeechRequest): Promise<Buffer> {
    const elapsedMs = startStopwatch();
    const apiKey = this.voice.apiKey;
    if (apiKey === undefined) {
      this.log('warn', request, { outcome: 'not_configured', durationMs: elapsedMs() });
      throw markLogged(new ServiceUnavailableException('Voice speech is not configured'));
    }
    await this.admit(user, request, elapsedMs);
    try {
      const audio = await this.client.speak(apiKey, request);
      this.log('info', request, { outcome: 'success', durationMs: elapsedMs(), status: 200, sizeBytes: audio.length });
      return audio;
    } catch (error) {
      throw this.failed(request, error, elapsedMs());
    }
  }

  private async admit(user: UserContext, request: SpeechRequest, elapsedMs: () => number): Promise<void> {
    try {
      await this.limiter.admit(user, 'speech');
    } catch (error) {
      this.log('info', request, { outcome: 'rate_limited', durationMs: elapsedMs() });
      throw error;
    }
  }

  private failed(request: SpeechRequest, error: unknown, durationMs: number): Error {
    const failure = error instanceof VoiceFailure ? error : undefined;
    this.log('error', request, {
      outcome: failure?.reason ?? 'failed',
      durationMs,
      status: failure?.status,
      errorClass: errorClassOf(failure?.cause ?? error),
    });
    return markLogged(new ServiceUnavailableException('Voice speech is unavailable'));
  }

  private log(level: 'info' | 'warn' | 'error', request: SpeechRequest, fields: LogFields): void {
    this.logger[level]('voice speech finished', {
      operation: 'voice.speak',
      dependency: 'openai',
      model: this.voice.speech.model,
      language: request.language,
      inputCharacters: request.text.length,
      ...fields,
    });
  }
}
