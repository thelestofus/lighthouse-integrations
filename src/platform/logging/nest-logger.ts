import type { LoggerService } from '@nestjs/common';
import { StructuredLogger } from './structured-logger.js';

export class NestLogger implements LoggerService {
  constructor(private readonly logger: StructuredLogger) {}

  log(message: unknown): void {
    this.logger.info(String(message));
  }

  warn(message: unknown): void {
    this.logger.warn(String(message));
  }

  error(message: unknown): void {
    this.logger.error(String(message));
  }
}
