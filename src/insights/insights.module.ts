import { Module } from '@nestjs/common';
import { AuthModule } from '../platform/auth/auth.module.js';
import { InsightController } from './insight.controller.js';
import { InsightLimiter } from './insight-limiter.js';
import { InsightModelClient } from './insight-model.client.js';
import { InsightService } from './insight.service.js';

@Module({
  imports: [AuthModule],
  controllers: [InsightController],
  providers: [InsightLimiter, InsightModelClient, InsightService],
})
export class InsightsModule {}
