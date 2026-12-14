import { Module } from '@nestjs/common';
import { AuthModule } from '../platform/auth/auth.module.js';
import { McpModule } from '../mcp/mcp.module.js';
import { AnswerPlanner } from './answer-planner.js';
import { CODEX_FACTORY, CodexAgentRunner, realCodexFactory } from './codex-agent-runner.js';
import { DeterministicAnswerer } from './deterministic/deterministic-answerer.js';
import { ProposalBuilder } from './deterministic/proposal-builder.js';
import { InvestigationController } from './investigation.controller.js';
import { InvestigationLimiter } from './investigation-limiter.js';
import { InvestigationRuns } from './investigation-runs.js';
import { InvestigationService } from './investigation.service.js';
import { ModelAnswerer } from './model-answerer.js';
import { ModelRoutesController } from './model-routes.controller.js';
import { PromptSectionsController } from './prompt-sections.controller.js';
import { ViewCatalogPrompt } from './prompts/view-catalog-prompt.js';

@Module({
  imports: [AuthModule, McpModule],
  controllers: [InvestigationController, PromptSectionsController, ModelRoutesController],
  providers: [
    { provide: CODEX_FACTORY, useValue: realCodexFactory },
    CodexAgentRunner,
    DeterministicAnswerer,
    ModelAnswerer,
    ViewCatalogPrompt,
    AnswerPlanner,
    ProposalBuilder,
    InvestigationLimiter,
    InvestigationRuns,
    InvestigationService,
  ],
})
export class AiModule {}
