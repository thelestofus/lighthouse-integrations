import { Global, Module } from '@nestjs/common';
import { SETTINGS, type Settings } from '../config/settings.js';
import { StructuredLogger } from './structured-logger.js';

@Global()
@Module({
  providers: [
    {
      provide: StructuredLogger,
      inject: [SETTINGS],
      useFactory: (settings: Settings) => new StructuredLogger(settings.environment),
    },
  ],
  exports: [StructuredLogger],
})
export class LoggingModule {}
