import { Module } from '@nestjs/common';
import { AuthModule } from '../platform/auth/auth.module.js';
import { McpModule } from '../mcp/mcp.module.js';
import { CODEX_FACTORY, CodexAgentRunner, realCodexFactory } from './codex-agent-runner.js';
import { DataFreshness } from './data-freshness.js';
import { DeterministicAnswerer } from './deterministic/deterministic-answerer.js';
import { ProposalBuilder } from './deterministic/proposal-builder.js';
import { InvestigationController } from './investigation.controller.js';
import { InvestigationLimiter } from './investigation-limiter.js';
import { InvestigationService } from './investigation.service.js';
import { ModelAnswerer } from './model-answerer.js';

@Module({
  imports: [AuthModule, McpModule],
  controllers: [InvestigationController],
  providers: [
    { provide: CODEX_FACTORY, useValue: realCodexFactory },
    CodexAgentRunner,
    DeterministicAnswerer,
    ModelAnswerer,
    ProposalBuilder,
    DataFreshness,
    InvestigationLimiter,
    InvestigationService,
  ],
})
export class AiModule {}
