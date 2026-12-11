import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { CorrelationContext } from './correlation-context.js';

export const CORRELATION_HEADER = 'X-Correlation-Id';

const VALID_CORRELATION_ID = /^[A-Za-z0-9._-]{8,64}$/;

@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const correlationId = this.resolve(request.header(CORRELATION_HEADER));
    response.setHeader(CORRELATION_HEADER, correlationId);
    CorrelationContext.run(correlationId, next);
  }

  private resolve(received: string | undefined): string {
    return received !== undefined && VALID_CORRELATION_ID.test(received)
      ? received
      : randomUUID();
  }
}
