import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AiModule } from './ai/ai.module.js';
import { HealthController } from './health/health.controller.js';
import { InsightsModule } from './insights/insights.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { AuthModule } from './platform/auth/auth.module.js';
import { ConfigModule } from './platform/config/config.module.js';
import { CorrelationMiddleware } from './platform/correlation/correlation.middleware.js';
import { ProblemDetailsFilter } from './platform/errors/problem-details.filter.js';
import { ALL_ROUTES_PATH, AccessLogMiddleware } from './platform/logging/access-log.middleware.js';
import { LoggingModule } from './platform/logging/logging.module.js';
import { RedisModule } from './platform/redis/redis.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { TimeModule } from './platform/time/time.module.js';
import { VoiceModule } from './voice/voice.module.js';

@Module({
  imports: [ConfigModule, LoggingModule, TimeModule, RedisModule, AuthModule, McpModule, AiModule, VoiceModule, InsightsModule, ReportsModule],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(CorrelationMiddleware, AccessLogMiddleware)
      .forRoutes({ path: ALL_ROUTES_PATH, method: RequestMethod.ALL });
  }
}
