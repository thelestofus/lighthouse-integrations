import { Body, Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../platform/auth/current-user.decorator.js';
import { InternalAuthGuard } from '../platform/auth/internal-auth.guard.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { failureStatusOf, NdjsonStream } from './investigation-progress.js';
import { parseInvestigationRequest } from './investigation.request.js';
import { InvestigationService } from './investigation.service.js';
import type { InvestigationResponse } from './investigation.types.js';

@Controller('internal/ai/investigations')
@UseGuards(InternalAuthGuard)
export class InvestigationController {
  constructor(private readonly service: InvestigationService) {}

  @Post()
  @HttpCode(200)
  investigate(@CurrentUser() user: UserContext, @Body() body: unknown): Promise<InvestigationResponse> {
    return this.service.investigate(user, parseInvestigationRequest(body));
  }

  @Post('stream')
  async stream(@CurrentUser() user: UserContext, @Body() body: unknown, @Res() response: Response): Promise<void> {
    const request = parseInvestigationRequest(body);
    const stream = new NdjsonStream(response);
    try {
      stream.answer(await this.service.investigate(user, request, stream));
    } catch (error) {
      if (!stream.isOpen) throw error;
      stream.failure(failureStatusOf(error));
    }
  }
}
