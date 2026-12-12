import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { JWTPayload } from 'jose';
import { ROLES, type Role, type UserContext } from './user-context.js';

interface UserClaims extends JWTPayload {
  preferred_username?: unknown;
  email?: unknown;
  realm_access?: { roles?: unknown };
}

@Injectable()
export class UserContextFactory {
  create(claims: UserClaims): UserContext {
    const { sub, preferred_username: username, email } = claims;
    if (typeof sub !== 'string' || typeof username !== 'string' || typeof email !== 'string') {
      throw new UnauthorizedException('Token lacks user identity');
    }
    return { subject: sub, username, email, role: this.singleRole(claims) };
  }

  private singleRole(claims: UserClaims): Role {
    const granted = Array.isArray(claims.realm_access?.roles) ? claims.realm_access.roles : [];
    if (granted.includes('admin')) throw new ForbiddenException('Administrators cannot run investigations');
    const matching = ROLES.filter((role) => granted.includes(role));
    const [role] = matching;
    if (role === undefined || matching.length !== 1) {
      throw new ForbiddenException('User must have exactly one Lighthouse role');
    }
    return role;
  }
}
