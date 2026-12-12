import type { Request } from 'express';

export const ROLES = ['employee', 'manager', 'training', 'finance'] as const;

export type Role = (typeof ROLES)[number];

export interface UserContext {
  readonly subject: string;
  readonly username: string;
  readonly email: string;
  readonly role: Role;
}

export interface AuthenticatedRequest extends Request {
  userContext: UserContext;
  userToken: string;
}
