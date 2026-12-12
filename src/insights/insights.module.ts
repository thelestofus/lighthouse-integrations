import { Module } from '@nestjs/common';
import { AuthModule } from '../platform/auth/auth.module.js';
import { CoverController } from './cover.controller.js';
import { CoverImageClient } from './cover-image.client.js';
import { CoverService } from './cover.service.js';
import { InsightController } from './insight.controller.js';
import { InsightLimiter } from './insight-limiter.js';
import { InsightModelClient } from './insight-model.client.js';
import { InsightService } from './insight.service.js';

@Module({
  imports: [AuthModule],
  controllers: [InsightController, CoverController],
  providers: [InsightLimiter, InsightModelClient, InsightService, CoverImageClient, CoverService],
})
export class InsightsModule {}
