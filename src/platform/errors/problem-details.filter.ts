import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { STATUS_CODES } from 'node:http';
import type { Request, Response } from 'express';
import { CorrelationContext } from '../correlation/correlation-context.js';
import { StructuredLogger } from '../logging/structured-logger.js';
import { isLogged } from './logged-errors.js';
import { RateLimitedException } from './rate-limited.exception.js';

const PROBLEM_CONTENT_TYPE = 'application/problem+json';
const NOT_FOUND_DETAIL = 'Resource not found.';
const GENERIC_SERVER_ERROR_DETAIL = 'An unexpected error occurred.';

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly logger: StructuredLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const status = this.statusOf(exception);
    const detail = this.detailOf(exception, status);
    this.logUnexpected(exception, status);
    if (exception instanceof RateLimitedException) {
      response.setHeader('Retry-After', String(exception.retryAfterSeconds));
    }
    response
      .status(status)
      .type(PROBLEM_CONTENT_TYPE)
      .send({
        type: 'about:blank',
        title: STATUS_CODES[status] ?? 'Error',
        status,
        detail,
        instance: request.path,
        correlationId: CorrelationContext.current(),
      });
  }

  private statusOf(exception: unknown): number {
    return exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
  }

  private detailOf(exception: unknown, status: number): string {
    if (status === HttpStatus.NOT_FOUND) return NOT_FOUND_DETAIL;
    if (exception instanceof HttpException && status < HttpStatus.INTERNAL_SERVER_ERROR) {
      return exception.message;
    }
    return GENERIC_SERVER_ERROR_DETAIL;
  }

  private logUnexpected(exception: unknown, status: number): void {
    if (status < HttpStatus.INTERNAL_SERVER_ERROR || isLogged(exception)) return;
    this.logger.error('unexpected error', {
      operation: 'http.request',
      outcome: 'failed',
      errorClass: exception instanceof Error ? exception.constructor.name : typeof exception,
    });
  }
}
