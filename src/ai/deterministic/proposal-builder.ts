import { Inject, Injectable } from '@nestjs/common';
import { InvestigationTools } from '../../mcp/investigation-tools.js';
import { CLOCK, type Clock } from '../../platform/time/clock.js';
import type { AnswerContext, Proposal } from '../investigation.types.js';
import { ACTION_INTENTS, detectIntent } from './intent-detector.js';
import { ProposalHandlers } from './proposal-handlers.js';
import { QueryRunner } from './query-runner.js';

@Injectable()
export class ProposalBuilder {
  constructor(
    private readonly tools: InvestigationTools,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async build(context: AnswerContext): Promise<Proposal | undefined> {
    const now = this.clock.now();
    const intent = detectIntent(context.session.user.role, context.question, now);
    if (intent === undefined || !ACTION_INTENTS.has(intent.name)) return undefined;
    const handlers = new ProposalHandlers(
      new QueryRunner(this.tools, context.session, context.signal),
      now.toISOString().slice(0, 10),
    );
    return (await handlers.handle(intent))?.proposal;
  }
}
