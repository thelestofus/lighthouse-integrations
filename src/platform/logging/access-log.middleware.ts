import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { CorrelationContext } from '../correlation/correlation-context.js';
import { StructuredLogger } from './structured-logger.js';
import { startStopwatch } from './stopwatch.js';

const UNMATCHED_ROUTE = 'unmatched';

export const ALL_ROUTES_PATH = '*path';

export function outcomeForStatus(status: number): string {
  if (status === 401 || status === 403) return 'denied';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'failed';
  if (status >= 400) return 'rejected';
  return 'success';
}

@Injectable()
export class AccessLogMiddleware implements NestMiddleware {
  constructor(private readonly logger: StructuredLogger) {}

  use(request: Request, response: Response, next: NextFunction): void {
    const elapsedMs = startStopwatch();
    const correlationId = CorrelationContext.current();
    response.on('finish', () => {
      this.logger.info('request completed', {
        correlationId,
        operation: 'http.request',
        method: request.method,
        route: this.routeTemplate(request),
        status: response.statusCode,
        outcome: outcomeForStatus(response.statusCode),
        durationMs: elapsedMs(),
      });
    });
    next();
  }

  private routeTemplate(request: Request): string {
    const template = request.route?.path as string | undefined;
    if (template === undefined || template === `/${ALL_ROUTES_PATH}`) return UNMATCHED_ROUTE;
    return `${request.baseUrl}${template}`;
  }
}
