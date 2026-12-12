import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { StructuredLogger } from '../logging/structured-logger.js';
import { TokenVerifier } from './token-verifier.js';
import { UserContextFactory } from './user-context.factory.js';
import type { AuthenticatedRequest } from './user-context.js';

const SERVICE_AUDIENCE = 'lighthouse-integrations';
const USER_AUDIENCE = 'lighthouse-api';
const ALLOWED_CLIENT = 'lighthouse-learning';
const ACCESS_TOKEN_TYPE = 'Bearer';
const BEARER = /^Bearer\s+(\S+)$/i;

@Injectable()
export class InternalAuthGuard implements CanActivate {
  constructor(
    private readonly verifier: TokenVerifier,
    private readonly userContextFactory: UserContextFactory,
    private readonly logger: StructuredLogger,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    try {
      request.userContext = await this.authenticate(request);
      request.userToken = this.bearerToken(request, 'x-user-authorization');
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof ForbiddenException) {
        this.logDenial(error);
      }
      throw error;
    }
  }

  private async authenticate(request: Request): Promise<AuthenticatedRequest['userContext']> {
    const serviceClaims = await this.verifier.verify(
      this.bearerToken(request, 'authorization'),
      SERVICE_AUDIENCE,
    );
    if (serviceClaims.azp !== ALLOWED_CLIENT) {
      throw new ForbiddenException('Client is not allowed');
    }
    const userClaims = await this.verifier.verify(
      this.bearerToken(request, 'x-user-authorization'),
      USER_AUDIENCE,
      ACCESS_TOKEN_TYPE,
    );
    return this.userContextFactory.create(userClaims);
  }

  private bearerToken(request: Request, header: string): string {
    const token = BEARER.exec(request.header(header) ?? '')?.[1];
    if (token === undefined) {
      throw new UnauthorizedException(`Missing bearer token in ${header}`);
    }
    return token;
  }

  private logDenial(error: UnauthorizedException | ForbiddenException): void {
    this.logger.warn('request denied', {
      operation:
        error instanceof UnauthorizedException
          ? 'security.authentication'
          : 'security.authorization',
      outcome: 'denied',
      reason: error instanceof UnauthorizedException ? 'unauthenticated' : 'forbidden',
    });
  }
}
