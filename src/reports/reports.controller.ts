import { BadRequestException, Controller, Get, Header, NotFoundException, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../platform/auth/current-user.decorator.js';
import { InternalAuthGuard } from '../platform/auth/internal-auth.guard.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { ReportService, type BuiltReport, type ReportSummary } from './report.service.js';

export type ReportResponse = Omit<BuiltReport, 'skipped'>;

@Controller('internal/analytics/reports')
@UseGuards(InternalAuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: UserContext): { readonly reports: readonly ReportSummary[] } {
    return { reports: this.reports.offered(user.role) };
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async report(
    @CurrentUser() user: UserContext,
    @Param('id') id: string,
    @Query('from') from: unknown,
    @Query('to') to: unknown,
  ): Promise<ReportResponse> {
    const build = await this.reports.build(user, id, { from, to });
    if ('unknown' in build) throw new NotFoundException();
    if ('invalid' in build) throw new BadRequestException(build.invalid);
    const { skipped: _skipped, ...report } = build.report;
    return report;
  }
}
