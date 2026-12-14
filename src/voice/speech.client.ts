import { Inject, Injectable } from '@nestjs/common';
import { SETTINGS, type Settings, type VoiceSettings } from '../platform/config/settings.js';
import type { SpeechLanguage, SpeechRequest } from './speech.request.js';
import { VoiceFailure, voiceFailureOf } from './voice-failure.js';

const MAX_SPEECH_BYTES = 5 * 1024 * 1024;

const INSTRUCTIONS: Readonly<Record<SpeechLanguage, string>> = {
  pt: 'Fale em português do Brasil, com naturalidade, como um colega prestativo. Dê leve ênfase à conclusão e faça uma pausa curta antes de uma ressalva. Leia números e prazos com clareza. Use entonação de pergunta apenas em perguntas.',
  en: 'Speak naturally, like a helpful colleague. Emphasize the main finding lightly and pause briefly before a caveat. Say figures and deadlines clearly. Use a questioning tone only for questions.',
};

@Injectable()
export class SpeechClient {
  private readonly voice: VoiceSettings;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.voice = settings.voice;
  }

  async speak(apiKey: string, request: SpeechRequest): Promise<Buffer> {
    const response = await this.post(apiKey, request);
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_SPEECH_BYTES) {
      await response.body?.cancel();
      throw new VoiceFailure('failed', response.status);
    }
    const audio = await this.audioOf(response);
    if (audio.length === 0) throw new VoiceFailure('failed', response.status);
    return audio;
  }

  private async post(apiKey: string, request: SpeechRequest): Promise<Response> {
    try {
      return await fetch(`${this.voice.baseUrl}/audio/speech`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({
          model: this.voice.speech.model,
          voice: this.voice.speech.voice,
          input: request.text,
          instructions: INSTRUCTIONS[request.language],
          response_format: 'mp3',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.voice.timeoutMs),
      });
    } catch (error) {
      throw voiceFailureOf(error);
    }
  }

  private async audioOf(response: Response): Promise<Buffer> {
    if (response.body === null) return Buffer.alloc(0);
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > MAX_SPEECH_BYTES) throw new VoiceFailure('failed', response.status);
        chunks.push(chunk);
      }
    } catch (error) {
      throw voiceFailureOf(error);
    }
    return Buffer.concat(chunks, total);
  }
}
