import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { CodexAgentRunner } from './codex-agent-runner.js';
import { ProposalBuilder } from './deterministic/proposal-builder.js';
import type { Answer, AnswerContext, EvidenceRef, InvestigationAnswerer } from './investigation.types.js';

const ModelOutput = z.object({
  answer: z.string(),
  evidence: z.array(
    z.object({
      label: z.string(),
      view: z.string(),
      rowIds: z.array(z.string()),
      sourceRefs: z.array(z.string()),
    }),
  ),
  followUps: z.array(z.string()).optional(),
});

const MAX_FOLLOW_UPS = 3;
const MAX_FOLLOW_UP_LENGTH = 120;

function followUpsOf(items: readonly string[] | undefined, question: string): string[] {
  const asked = question.trim().toLowerCase();
  const kept = (items ?? []).map((item) => item.trim()).filter((item) => item.length > 0 && item.length <= MAX_FOLLOW_UP_LENGTH && item.toLowerCase() !== asked);
  return [...new Set(kept)].slice(0, MAX_FOLLOW_UPS);
}

function rowIdCount(items: EvidenceRef[]): number {
  return items.reduce((total, item) => total + item.rowIds.length, 0);
}

export class ModelOutputError extends Error {
  constructor() {
    super('The model did not return the required output');
  }
}

@Injectable()
export class ModelAnswerer implements InvestigationAnswerer {
  readonly mode = 'model' as const;

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly runner: CodexAgentRunner,
    private readonly proposals: ProposalBuilder,
    private readonly logger: StructuredLogger,
  ) {}

  async answer(context: AnswerContext): Promise<Answer> {
    const { model, auth, mcpUrl, limits } = this.settings.ai;
    if (!auth) throw new Error('Codex authentication is required for model mode');
    const run = await this.runner.run({
      question: context.question,
      history: context.history,
      role: context.session.user.role,
      model: context.session.policy && context.session.policy.model !== 'default' ? context.session.policy.model : model,
      tools: context.session.policy?.tools,
      prompt: context.session.policy?.prompt ?? '',
      auth,
      mcpUrl,
      bearer: context.bearer,
      signal: context.signal,
    });
    if (run.usage !== null && run.usage.outputTokens > limits.maxOutputTokens) {
      return {
        answer: 'The investigation exceeded its output token budget and was discarded.',
        evidence: [],
        usage: run.usage,
        refused: true,
      };
    }
    const parsed = this.parse(run.finalResponse);
    const evidence = this.confirmed(context, parsed.evidence);
    context.session.grantProposalBudget();
    const proposal = context.session.policy?.skills.length === 0 || !context.session.allowsTool('run_sql')
      ? undefined
      : await this.proposals.build(context);
    const followUps = followUpsOf(parsed.followUps, context.question);
    return { answer: parsed.answer, evidence, usage: run.usage, ...(followUps.length > 0 ? { followUps } : {}), ...(proposal === undefined ? {} : { proposal }) };
  }

  private confirmed(context: AnswerContext, claimed: EvidenceRef[]): EvidenceRef[] {
    const evidence = context.session.returnedEvidence.confirm(claimed);
    this.logger.info('model evidence checked', {
      operation: 'ai.evidence',
      outcome: 'success',
      droppedEvidence: rowIdCount(claimed) - rowIdCount(evidence),
    });
    return evidence;
  }

  private parse(finalResponse: string): Pick<Answer, 'answer' | 'evidence' | 'followUps'> {
    try {
      return ModelOutput.parse(JSON.parse(finalResponse));
    } catch {
      throw new ModelOutputError();
    }
  }
}
