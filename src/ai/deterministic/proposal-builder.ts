import { withoutScenario } from '../../platform/auth/user-context.js';
import { Inject, Injectable } from '@nestjs/common';
import { InvestigationTools } from '../../mcp/investigation-tools.js';
import { CLOCK, type Clock } from '../../platform/time/clock.js';
import type { AnswerContext, Proposal } from '../investigation.types.js';
import { ACTION_INTENTS, detectIntent, type Intent, type IntentName } from './intent-detector.js';
import { detectLanguage } from './language.js';
import { messagesFor } from './messages.js';
import { ProposalHandlers } from './proposal-handlers.js';
import { QueryRunner } from './query-runner.js';
import { Question } from './question.js';

const LISTING_INTENTS: ReadonlySet<IntentName> = new Set([
  'REQUESTS_AT_TRAINING',
  'PENDING_FINANCE_REQUESTS',
  'MANAGER_PENDING_REQUESTS',
]);
const DECIDE_REQUESTS: Intent = { name: 'DECIDE_REQUESTS' };

function proposalIntent(intent: Intent | undefined): Intent | undefined {
  if (intent === undefined) return undefined;
  if (ACTION_INTENTS.has(intent.name)) return intent;
  return LISTING_INTENTS.has(intent.name) ? DECIDE_REQUESTS : undefined;
}

@Injectable()
export class ProposalBuilder {
  constructor(
    private readonly tools: InvestigationTools,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async build(context: AnswerContext): Promise<Proposal | undefined> {
    const now = this.clock.now();
    const { role } = context.session.user;
    const intent = proposalIntent(detectIntent(role, context.question, now));
    if (intent === undefined) return undefined;
    const handlers = new ProposalHandlers(
      new QueryRunner(this.tools, context.session, context.signal, withoutScenario(context.session.user)),
      now.toISOString().slice(0, 10),
      messagesFor(detectLanguage(new Question(context.question))),
      role,
    );
    return (await handlers.handle(intent, context.session.policy))?.proposal;
  }
}
