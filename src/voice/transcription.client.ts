import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { SETTINGS, type Settings, type VoiceSettings } from '../platform/config/settings.js';
import { AUDIO_EXTENSIONS, type TranscriptionRequest } from './transcription.request.js';
import { VoiceFailure, voiceFailureOf } from './voice-failure.js';

const TranscriptionResponseSchema = z.object({ text: z.string() });

@Injectable()
export class TranscriptionClient {
  private readonly voice: VoiceSettings;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.voice = settings.voice;
  }

  async transcribe(apiKey: string, request: TranscriptionRequest): Promise<string> {
    const response = await this.post(apiKey, request);
    if (!response.ok) {
      await response.body?.cancel();
      throw new VoiceFailure(response.status === 400 ? 'rejected' : 'failed', response.status);
    }
    const parsed = TranscriptionResponseSchema.safeParse(await this.json(response));
    if (!parsed.success) throw new VoiceFailure('failed', response.status);
    return parsed.data.text;
  }

  private async post(apiKey: string, request: TranscriptionRequest): Promise<Response> {
    try {
      return await fetch(`${this.voice.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        body: this.formOf(request),
        redirect: 'error',
        signal: AbortSignal.timeout(this.voice.timeoutMs),
      });
    } catch (error) {
      throw voiceFailureOf(error);
    }
  }

  private async json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch (error) {
      throw voiceFailureOf(error);
    }
  }

  private formOf(request: TranscriptionRequest): FormData {
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(request.audio)], { type: request.contentType }),
      `audio.${AUDIO_EXTENSIONS[request.contentType]}`,
    );
    form.append('model', this.voice.model);
    if (request.language !== 'auto') form.append('language', request.language);
    if (request.vocabulary !== undefined) form.append('prompt', request.vocabulary);
    form.append('response_format', 'json');
    return form;
  }
}
