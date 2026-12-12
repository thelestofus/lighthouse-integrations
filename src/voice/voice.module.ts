import { Module } from '@nestjs/common';
import { McpModule } from '../mcp/mcp.module.js';
import { AuthModule } from '../platform/auth/auth.module.js';
import { IntentClient } from './intent.client.js';
import { IntentService } from './intent.service.js';
import { SpeechClient } from './speech.client.js';
import { SpeechService } from './speech.service.js';
import { TranscriptionClient } from './transcription.client.js';
import { VoiceController } from './voice.controller.js';
import { VoiceLimiter } from './voice-limiter.js';
import { VoiceService } from './voice.service.js';

@Module({
  imports: [AuthModule, McpModule],
  controllers: [VoiceController],
  providers: [IntentClient, IntentService, SpeechClient, SpeechService, TranscriptionClient, VoiceLimiter, VoiceService],
})
export class VoiceModule {}
