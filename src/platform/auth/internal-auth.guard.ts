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

function bearerToken(request: Request, header: string): string {
  const token = BEARER.exec(request.header(header) ?? '')?.[1];
  if (token === undefined) {
    throw new UnauthorizedException(`Missing bearer token in ${header}`);
  }
  return token;
}

async function verifyService(verifier: TokenVerifier, request: Request): Promise<void> {
  const serviceClaims = await verifier.verify(bearerToken(request, 'authorization'), SERVICE_AUDIENCE);
  if (serviceClaims.azp !== ALLOWED_CLIENT) {
    throw new ForbiddenException('Client is not allowed');
  }
}

async function guarded<T>(logger: StructuredLogger, check: () => Promise<T>): Promise<T> {
  try {
    return await check();
  } catch (error) {
    if (error instanceof UnauthorizedException || error instanceof ForbiddenException) {
      logger.warn('request denied', {
        operation:
          error instanceof UnauthorizedException
            ? 'security.authentication'
            : 'security.authorization',
        outcome: 'denied',
        reason: error instanceof UnauthorizedException ? 'unauthenticated' : 'forbidden',
      });
    }
    throw error;
  }
}

@Injectable()
export class InternalAuthGuard implements CanActivate {
  constructor(
    private readonly verifier: TokenVerifier,
    private readonly userContextFactory: UserContextFactory,
    private readonly logger: StructuredLogger,
  ) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return guarded(this.logger, async () => {
      await verifyService(this.verifier, request);
      const userToken = bearerToken(request, 'x-user-authorization');
      const userClaims = await this.verifier.verify(userToken, USER_AUDIENCE, ACCESS_TOKEN_TYPE);
      request.userContext = this.userContextFactory.create(userClaims);
      request.userToken = userToken;
      return true;
    });
  }
}

@Injectable()
export class ServiceAuthGuard implements CanActivate {
  constructor(
    private readonly verifier: TokenVerifier,
    private readonly logger: StructuredLogger,
  ) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    return guarded(this.logger, async () => {
      await verifyService(this.verifier, request);
      return true;
    });
  }
}
