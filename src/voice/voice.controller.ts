import { Body, Controller, Header, HttpCode, Post, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../platform/auth/current-user.decorator.js';
import { InternalAuthGuard } from '../platform/auth/internal-auth.guard.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { parseIntentRequest, type IntentResponse } from './intent.request.js';
import { IntentService } from './intent.service.js';
import { parseSpeechRequest } from './speech.request.js';
import { SpeechService } from './speech.service.js';
import { parseTranscriptionRequest, TRANSCRIPTION_UPLOAD, type UploadedAudio } from './transcription.request.js';
import { VoiceService, type TranscriptionResponse } from './voice.service.js';

@Controller('internal/voice')
@UseGuards(InternalAuthGuard)
export class VoiceController {
  constructor(
    private readonly service: VoiceService,
    private readonly speech: SpeechService,
    private readonly intent: IntentService,
  ) {}

  @Post('transcriptions')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('audio', TRANSCRIPTION_UPLOAD))
  transcribe(
    @CurrentUser() user: UserContext,
    @UploadedFile() audio: UploadedAudio | undefined,
    @Body() body: unknown,
  ): Promise<TranscriptionResponse> {
    return this.service.transcribe(user, parseTranscriptionRequest(audio, body));
  }

  @Post('speech')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async speak(@CurrentUser() user: UserContext, @Body() body: unknown): Promise<StreamableFile> {
    const audio = await this.speech.speak(user, parseSpeechRequest(body));
    return new StreamableFile(audio, { type: 'audio/mpeg', length: audio.length });
  }

  @Post('intent')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  resolveIntent(@CurrentUser() user: UserContext, @Body() body: unknown): Promise<IntentResponse> {
    return this.intent.resolve(user, parseIntentRequest(body));
  }
}
