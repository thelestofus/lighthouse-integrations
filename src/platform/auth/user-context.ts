import type { Request } from 'express';

export const ROLES = ['employee', 'manager', 'training', 'finance'] as const;

export type Role = (typeof ROLES)[number];

export interface UserContext {
  readonly subject: string;
  readonly username: string;
  readonly email: string;
  readonly role: Role;
  readonly scenarioId?: string;
}

export function withoutScenario(user: UserContext): UserContext {
  const { scenarioId: _scenarioId, ...baseline } = user;
  return baseline;
}

export interface AuthenticatedRequest extends Request {
  userContext: UserContext;
  userToken: string;
}
