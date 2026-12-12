import { Inject, Injectable } from '@nestjs/common';
import { InvestigationTools } from '../../mcp/investigation-tools.js';
import type { UserContext } from '../../platform/auth/user-context.js';
import { CLOCK, type Clock } from '../../platform/time/clock.js';
import { DataFreshness } from '../data-freshness.js';
import type { Answer, AnswerContext, InvestigationAnswerer } from '../investigation.types.js';
import { AnalysisHandlers } from './analysis-handlers.js';
import { FinanceHandlers } from './finance-handlers.js';
import { detectIntent } from './intent-detector.js';
import { detectLanguage } from './language.js';
import { messagesFor, type Messages } from './messages.js';
import { ProposalHandlers } from './proposal-handlers.js';
import { QueryRunner } from './query-runner.js';
import { Question } from './question.js';
import { TrainingHandlers } from './training-handlers.js';

const DATE_LENGTH = 10;

@Injectable()
export class DeterministicAnswerer implements InvestigationAnswerer {
  readonly mode = 'deterministic' as const;

  constructor(
    private readonly tools: InvestigationTools,
    private readonly freshness: DataFreshness,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async answer(context: AnswerContext): Promise<Answer> {
    const { user } = context.session;
    const question = new Question(context.question);
    const messages = messagesFor(detectLanguage(question));
    if (mentionsAnotherPerson(user, question)) return this.refusal(user, messages, true);
    const now = this.clock.now();
    const intent = detectIntent(user.role, context.question, now);
    if (intent === undefined) return this.refusal(user, messages, false);
    if (!context.session.allowsTool('run_sql')) return this.refusal(user, messages, false);
    const runner = new QueryRunner(this.tools, context.session, context.signal);
    const answer =
      (await new AnalysisHandlers(runner, messages).handle(intent)) ??
      (await new TrainingHandlers(runner, messages).handle(intent)) ??
      (await new FinanceHandlers(runner, messages).handle(intent)) ??
      (await new ProposalHandlers(runner, now.toISOString().slice(0, 10), messages, user.role).handle(intent, context.session.policy));
    return answer === undefined ? this.refusal(user, messages, false) : this.withFootnotes(answer, user, messages);
  }

  private async withFootnotes(answer: Answer, user: UserContext, messages: Messages): Promise<Answer> {
    const dataAsOf = await this.freshness.read(user);
    const dataDate = messages.dataDate(dataAsOf === null ? null : dataAsOf.slice(0, DATE_LENGTH));
    return { ...answer, answer: [answer.answer, dataDate, messages.scopeNote].join('\n') };
  }

  private refusal(user: UserContext, messages: Messages, outOfScope: boolean): Answer {
    const capabilities = [messages.refusalHeading, ...messages.capabilities[user.role]];
    return {
      answer: (outOfScope ? [messages.outOfScope, ...capabilities] : capabilities).join('\n'),
      evidence: [],
      usage: null,
      refused: true,
    };
  }
}

function mentionsAnotherPerson(user: UserContext, question: Question): boolean {
  if (user.role === 'training') return false;
  return question.emails().some((email) => email !== user.email.toLowerCase());
}
