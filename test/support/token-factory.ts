import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload, type JWTVerifyGetKey } from 'jose';

export const ISSUER = 'http://issuer.test/realms/lighthouse';

export interface IssuedToken {
  readonly audience: string | string[];
  readonly authorizedParty?: string;
  readonly claims?: JWTPayload;
  readonly issuer?: string;
  readonly expiresAt?: number | null;
}

export class TokenFactory {
  private constructor(
    private readonly privateKey: CryptoKey,
    readonly keySource: JWTVerifyGetKey,
  ) {}

  static async create(): Promise<TokenFactory> {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), alg: 'RS256', use: 'sig' };
    return new TokenFactory(privateKey, createLocalJWKSet({ keys: [jwk] }));
  }

  async issue(token: IssuedToken): Promise<string> {
    const jwt = new SignJWT({ azp: token.authorizedParty, ...token.claims })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(token.issuer ?? ISSUER)
      .setAudience(token.audience)
      .setIssuedAt();
    if (token.expiresAt !== null) jwt.setExpirationTime(token.expiresAt ?? '5m');
    return jwt.sign(this.privateKey);
  }

  serviceToken(overrides: Partial<IssuedToken> = {}): Promise<string> {
    return this.issue({
      audience: ['lighthouse-integrations'],
      authorizedParty: 'lighthouse-learning',
      ...overrides,
    });
  }

  userToken(roles: string[], overrides: Partial<IssuedToken> = {}): Promise<string> {
    return this.issue({
      audience: ['lighthouse-api'],
      authorizedParty: 'lighthouse-web',
      claims: {
        typ: 'Bearer',
        sub: 'user-subject-1',
        preferred_username: 'synthetic.user',
        email: 'synthetic.user@example.test',
        realm_access: { roles },
      },
      ...overrides,
    });
  }
}

export function identityClaims(email: string, role: string): JWTPayload {
  return {
    typ: 'Bearer',
    sub: `subject-${email}`,
    preferred_username: email,
    email,
    realm_access: { roles: [role] },
  };
}
