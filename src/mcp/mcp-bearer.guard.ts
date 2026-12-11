import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import type { InvestigationSession } from './investigation-session.js';
import { McpSessionStore } from './mcp-session-store.js';

const BEARER = /^Bearer\s+(\S+)$/i;

export interface McpRequest extends Request {
  investigationSession: InvestigationSession;
}

@Injectable()
export class McpBearerGuard implements CanActivate {
  constructor(
    private readonly sessions: McpSessionStore,
    private readonly logger: StructuredLogger,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<McpRequest>();
    const bearer = BEARER.exec(request.header('authorization') ?? '')?.[1];
    const session = bearer === undefined ? undefined : this.sessions.find(bearer);
    if (session === undefined) {
      this.logger.warn('request denied', {
        operation: 'security.authentication',
        outcome: 'denied',
        reason: 'unauthenticated',
      });
      throw new UnauthorizedException('Invalid MCP session');
    }
    request.investigationSession = session;
    return true;
  }
}
