import { Module } from '@nestjs/common';
import { createRemoteJWKSet } from 'jose';
import { SETTINGS, type Settings } from '../config/settings.js';
import { InternalAuthGuard, ServiceAuthGuard } from './internal-auth.guard.js';
import { JWT_KEY_SOURCE, TokenVerifier } from './token-verifier.js';
import { UserContextFactory } from './user-context.factory.js';

@Module({
  providers: [
    {
      provide: JWT_KEY_SOURCE,
      inject: [SETTINGS],
      useFactory: (settings: Settings) => createRemoteJWKSet(new URL(settings.oidcJwkSetUri)),
    },
    TokenVerifier,
    UserContextFactory,
    InternalAuthGuard,
    ServiceAuthGuard,
  ],
  exports: [InternalAuthGuard, ServiceAuthGuard, TokenVerifier, UserContextFactory],
})
export class AuthModule {}
