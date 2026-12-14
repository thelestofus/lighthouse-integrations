import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, UserToken } from '../platform/auth/current-user.decorator.js';
import { InternalAuthGuard } from '../platform/auth/internal-auth.guard.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { failureStatusOf, NdjsonStream } from './investigation-progress.js';
import { parseInvestigationRequest } from './investigation.request.js';
import { InvestigationCancelled, InvestigationRuns } from './investigation-runs.js';
import { InvestigationService } from './investigation.service.js';
import type { InvestigationResponse } from './investigation.types.js';

@Controller('internal/ai/investigations')
@UseGuards(InternalAuthGuard)
export class InvestigationController {
  constructor(private readonly service: InvestigationService, private readonly runs: InvestigationRuns) {}

  @Post()
  @HttpCode(200)
  investigate(@CurrentUser() user: UserContext, @UserToken() token: string, @Body() body: unknown): Promise<InvestigationResponse> {
    return this.service.investigate(user, parseInvestigationRequest(body), undefined, token);
  }

  @Post(':requestId/cancel')
  @HttpCode(204)
  cancel(@CurrentUser() user: UserContext, @Param('requestId', ParseUUIDPipe) requestId: string): Promise<void> {
    return this.runs.cancel(user, requestId);
  }

  @Post('stream')
  async stream(
    @CurrentUser() user: UserContext,
    @UserToken() token: string,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    const request = parseInvestigationRequest(body);
    const stream = new NdjsonStream(response);
    try {
      const disconnected = new AbortController();
      response.once('close', () => disconnected.abort(new InvestigationCancelled()));
      const answer = await this.runs.run(user, (signal) =>
        this.service.investigate(user, request, stream, token, AbortSignal.any([signal, disconnected.signal])),
      );
      stream.answer(answer);
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof InvestigationCancelled) return stream.cancelled();
      if (!stream.isOpen) throw error;
      stream.failure(failureStatusOf(error));
    }
  }
}
