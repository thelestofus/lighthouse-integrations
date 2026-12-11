import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { InternalAuthGuard } from '../../src/platform/auth/internal-auth.guard.js';
import { CurrentUser } from '../../src/platform/auth/current-user.decorator.js';
import type { UserContext } from '../../src/platform/auth/user-context.js';

@Controller('probe')
@UseGuards(InternalAuthGuard)
export class ProbeController {
  @Get('boom')
  boom(): never {
    throw new TypeError('synthetic failure for synthetic.user@example.test');
  }

  @Get(':id')
  show(@Param('id') id: string, @CurrentUser() user: UserContext): { id: string; user: UserContext } {
    return { id, user };
  }
}
