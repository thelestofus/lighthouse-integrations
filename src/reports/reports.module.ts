import { Module } from '@nestjs/common';
import { McpModule } from '../mcp/mcp.module.js';
import { AuthModule } from '../platform/auth/auth.module.js';
import { ReportsController } from './reports.controller.js';

@Module({
  imports: [AuthModule, McpModule],
  controllers: [ReportsController],
})
export class ReportsModule {}
