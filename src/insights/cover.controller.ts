import { Body, Controller, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../platform/auth/current-user.decorator.js';
import { InternalAuthGuard } from '../platform/auth/internal-auth.guard.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { CoverService, type GeneratedCover } from './cover.service.js';

@Controller('internal/ai/covers')
@UseGuards(InternalAuthGuard)
export class CoverController {
  constructor(private readonly service: CoverService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  generate(@CurrentUser() user: UserContext, @Body() body: unknown): Promise<GeneratedCover> {
    return this.service.generate(user, body);
  }
}
