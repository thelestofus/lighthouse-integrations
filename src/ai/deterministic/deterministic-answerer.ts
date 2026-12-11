import { Inject, Injectable } from '@nestjs/common';
import { InvestigationTools } from '../../mcp/investigation-tools.js';
import type { Role } from '../../platform/auth/user-context.js';
import { CLOCK, type Clock } from '../../platform/time/clock.js';
import type { Answer, AnswerContext, InvestigationAnswerer } from '../investigation.types.js';
import { AnalysisHandlers } from './analysis-handlers.js';
import { CAPABILITIES, detectIntent } from './intent-detector.js';
import { ProposalHandlers } from './proposal-handlers.js';
import { QueryRunner } from './query-runner.js';

const SCOPE_NOTE = 'Only the rows you are allowed to see are included.';

@Injectable()
export class DeterministicAnswerer implements InvestigationAnswerer {
  readonly mode = 'deterministic' as const;

  constructor(
    private readonly tools: InvestigationTools,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async answer(context: AnswerContext): Promise<Answer> {
    const { role } = context.session.user;
    const now = this.clock.now();
    const intent = detectIntent(role, context.question, now);
    if (intent === undefined) return this.unknownIntent(role);
    const runner = new QueryRunner(this.tools, context.session, context.signal);
    const today = now.toISOString().slice(0, 10);
    const answer =
      (await new AnalysisHandlers(runner).handle(intent)) ??
      (await new ProposalHandlers(runner, today).handle(intent));
    return answer === undefined ? this.unknownIntent(role) : { ...answer, answer: `${answer.answer}\n${SCOPE_NOTE}` };
  }

  private unknownIntent(role: Role): Answer {
    return {
      answer: ['I can only answer these questions without the model:', ...CAPABILITIES[role]].join('\n'),
      evidence: [],
      usage: null,
      refused: true,
    };
  }
}
