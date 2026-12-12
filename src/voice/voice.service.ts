import { BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { allTerms, DomainVocabulary } from '../mcp/domain-vocabulary.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings, type VoiceSettings } from '../platform/config/settings.js';
import { markLogged } from '../platform/errors/logged-errors.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import type { LogFields } from '../platform/logging/log-fields.js';
import { promptWith, reviseTranscript } from './transcript-terms.js';
import { TranscriptionClient } from './transcription.client.js';
import type { TranscriptionRequest } from './transcription.request.js';
import { errorClassOf, VoiceFailure } from './voice-failure.js';
import { VoiceLimiter } from './voice-limiter.js';

export interface TranscriptionResponse {
  readonly text: string;
}

@Injectable()
export class VoiceService {
  private readonly voice: VoiceSettings;

  constructor(
    @Inject(SETTINGS) settings: Settings,
    private readonly limiter: VoiceLimiter,
    private readonly client: TranscriptionClient,
    private readonly vocabulary: DomainVocabulary,
    private readonly logger: StructuredLogger,
  ) {
    this.voice = settings.voice;
  }

  async transcribe(user: UserContext, request: TranscriptionRequest): Promise<TranscriptionResponse> {
    const elapsedMs = startStopwatch();
    const apiKey = this.voice.apiKey;
    if (apiKey === undefined) {
      this.log('warn', request, { outcome: 'not_configured', durationMs: elapsedMs() });
      throw markLogged(new ServiceUnavailableException('Voice transcription is not configured'));
    }
    await this.admit(user, request, elapsedMs);
    const terms = allTerms(await this.vocabulary.termsFor(user));
    const prompt = promptWith(request.vocabulary, terms);
    const { vocabulary: _vocabulary, ...audio } = request;
    try {
      const text = await this.client.transcribe(apiKey, prompt === undefined ? audio : { ...audio, vocabulary: prompt });
      const revised = reviseTranscript(text.trim(), terms, prompt);
      this.log('info', request, {
        outcome: 'success',
        durationMs: elapsedMs(),
        count: revised.corrections,
        ...(revised.echoed ? { reason: 'prompt_echo' } : {}),
      });
      return { text: revised.text };
    } catch (error) {
      throw this.failed(request, error, elapsedMs());
    }
  }

  private async admit(user: UserContext, request: TranscriptionRequest, elapsedMs: () => number): Promise<void> {
    try {
      await this.limiter.admit(user, 'transcription');
    } catch (error) {
      this.log('info', request, { outcome: 'rate_limited', durationMs: elapsedMs() });
      throw error;
    }
  }

  private failed(request: TranscriptionRequest, error: unknown, durationMs: number): Error {
    const failure = error instanceof VoiceFailure ? error : undefined;
    const reason = failure?.reason ?? 'failed';
    this.log(reason === 'rejected' ? 'warn' : 'error', request, {
      outcome: reason,
      durationMs,
      status: failure?.status,
      errorClass: errorClassOf(failure?.cause ?? error),
    });
    return markLogged(
      reason === 'rejected'
        ? new BadRequestException('The audio could not be transcribed')
        : new ServiceUnavailableException('Voice transcription is unavailable'),
    );
  }

  private log(level: 'info' | 'warn' | 'error', request: TranscriptionRequest, fields: LogFields): void {
    this.logger[level]('voice transcription finished', {
      operation: 'voice.transcribe',
      dependency: 'openai',
      model: this.voice.model,
      language: request.language,
      sizeBytes: request.audio.length,
      ...fields,
    });
  }
}
