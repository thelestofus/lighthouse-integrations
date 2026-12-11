import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest, UserContext } from './user-context.js';

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): UserContext =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().userContext,
);
