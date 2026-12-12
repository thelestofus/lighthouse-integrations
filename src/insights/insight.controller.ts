import { Body, Controller, Header, HttpCode, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../platform/auth/current-user.decorator.js';
import { InternalAuthGuard } from '../platform/auth/internal-auth.guard.js';
import type { UserContext } from '../platform/auth/user-context.js';
import type { CertificateReading } from './insight-kinds.js';
import { CERTIFICATE_UPLOAD, parseCertificateRequest, type UploadedDocument } from './insight-request.js';
import { InsightService } from './insight.service.js';

@Controller('internal/ai/insights')
@UseGuards(InternalAuthGuard)
export class InsightController {
  constructor(private readonly service: InsightService) {}

  @Post('certificate-reading')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(FileInterceptor('file', CERTIFICATE_UPLOAD))
  readCertificate(
    @CurrentUser() user: UserContext,
    @UploadedFile() file: UploadedDocument | undefined,
    @Body() body: unknown,
  ): Promise<CertificateReading> {
    return this.service.readCertificate(user, parseCertificateRequest(file, body));
  }

  @Post(':kind')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  generate(@CurrentUser() user: UserContext, @Param('kind') kind: string, @Body() body: unknown): Promise<unknown> {
    return this.service.generate(user, kind, body);
  }
}
