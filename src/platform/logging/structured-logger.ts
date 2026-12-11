import { pino, type DestinationStream, type Logger } from 'pino';
import { CorrelationContext } from '../correlation/correlation-context.js';
import { allowedFields, scrubValue, type LogFields } from './log-fields.js';

export const SERVICE_NAME = 'integrations';

export class StructuredLogger {
  private readonly logger: Logger;

  constructor(environment: string, destination: DestinationStream = process.stdout) {
    this.logger = pino(
      {
        base: null,
        messageKey: 'message',
        timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
        formatters: { level: (label) => ({ level: label }) },
        mixin: () => ({
          service: SERVICE_NAME,
          environment,
          correlationId: CorrelationContext.current(),
        }),
      },
      destination,
    );
  }

  info(message: string, fields: LogFields = {}): void {
    this.logger.info(allowedFields(fields), this.scrub(message));
  }

  warn(message: string, fields: LogFields = {}): void {
    this.logger.warn(allowedFields(fields), this.scrub(message));
  }

  error(message: string, fields: LogFields = {}): void {
    this.logger.error(allowedFields(fields), this.scrub(message));
  }

  private scrub(message: string): string {
    return String(scrubValue(message));
  }
}
