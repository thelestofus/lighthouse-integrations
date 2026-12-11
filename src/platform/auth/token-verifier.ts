import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { SETTINGS, type Settings } from '../config/settings.js';
import { startStopwatch } from '../logging/stopwatch.js';
import { StructuredLogger } from '../logging/structured-logger.js';

export const JWT_KEY_SOURCE = Symbol('JWT_KEY_SOURCE');

const TOKEN_REJECTION_CODES: ReadonlySet<string> = new Set([
  errors.JWTExpired.code,
  errors.JWTClaimValidationFailed.code,
  errors.JWTInvalid.code,
  errors.JWSInvalid.code,
  errors.JWSSignatureVerificationFailed.code,
  errors.JOSEAlgNotAllowed.code,
  errors.JOSENotSupported.code,
  errors.JWKSNoMatchingKey.code,
  errors.JWKSMultipleMatchingKeys.code,
]);

@Injectable()
export class TokenVerifier {
  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(JWT_KEY_SOURCE) private readonly keySource: JWTVerifyGetKey,
    private readonly logger: StructuredLogger,
  ) {}

  async verify(token: string, audience: string, type?: string): Promise<JWTPayload> {
    const elapsedMs = startStopwatch();
    try {
      const { payload } = await jwtVerify(token, this.keySource, {
        issuer: this.settings.oidcIssuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp'],
      });
      if (type !== undefined && payload.typ !== type) throw new errors.JWTClaimValidationFailed('unexpected token type', payload, 'typ', 'check_failed');
      return payload;
    } catch (error) {
      throw this.translate(error, elapsedMs());
    }
  }

  private translate(error: unknown, durationMs: number): Error {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && TOKEN_REJECTION_CODES.has(code)) {
      return new UnauthorizedException('Invalid token');
    }
    this.logger.error('key set unavailable', {
      dependency: 'keycloak',
      outcome: 'failed',
      durationMs,
      errorClass: error instanceof Error ? error.constructor.name : typeof error,
    });
    return new ServiceUnavailableException('Identity provider unavailable');
  }
}
