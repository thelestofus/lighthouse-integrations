import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { placeCharts } from '../mcp/charts/chart-markers.js';
import { DomainVocabulary } from '../mcp/domain-vocabulary.js';
import { InvestigationTools } from '../mcp/investigation-tools.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { startStopwatch } from '../platform/logging/stopwatch.js';
import { StructuredLogger } from '../platform/logging/structured-logger.js';
import { buildPrompt } from './agent-prompt.js';
import { CodexAgentRunner } from './codex-agent-runner.js';
import { ProposalBuilder } from './deterministic/proposal-builder.js';
import type { Answer, AnswerContext, EvidenceRef, InvestigationAnswerer } from './investigation.types.js';
import { fastPreview } from './prompts/fast-preview.js';
import { renderKnownNames } from './prompts/known-names.js';
import { ViewCatalogPrompt } from './prompts/view-catalog-prompt.js';
import { readToolNames } from './role-policy.js';

const ModelOutput = z.object({
  speech: z.string().trim().optional(),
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
    private readonly catalog: ViewCatalogPrompt,
    private readonly vocabulary: DomainVocabulary,
    private readonly tools: InvestigationTools,
  ) {}

  async answer(context: AnswerContext): Promise<Answer> {
    const { auth, mcpUrl, limits } = this.settings.ai;
    if (!auth) throw new Error('Codex authentication is required for model mode');
    if (context.model === undefined) throw new Error('A model selection is required for model mode');
    const elapsedMs = startStopwatch();
    const prompt = await this.prompt(context);
    const promptMs = elapsedMs();
    let firstToolMs: number | undefined;
    context.session.onRecord(() => { firstToolMs ??= elapsedMs() - promptMs; });
    const run = await this.runner.run({
      prompt,
      model: context.model,
      tools: context.session.policy?.tools,
      auth,
      mcpUrl,
      bearer: context.bearer,
      signal: context.signal,
      onText: context.onText,
      onSpeech: context.onSpeech,
    });
    this.logger.info('model run finished', {
      operation: 'ai.model',
      investigationId: context.session.investigationId,
      inputCharacters: prompt.length,
      promptMs,
      firstToolMs,
      durationMs: elapsedMs() - promptMs,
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
    const charted = placeCharts(parsed.answer, context.session.charts);
    return {
      answer: context.session.requestTables.render(charted.answer),
      ...(context.onSpeech && parsed.speech ? { speech: parsed.speech } : {}),
      evidence,
      usage: run.usage,
      ...(charted.charts.length > 0 ? { charts: charted.charts } : {}),
      ...(followUps.length > 0 ? { followUps } : {}),
      ...(proposal === undefined ? {} : { proposal }),
    };
  }

  private async prompt(context: AnswerContext): Promise<string> {
    const { session } = context;
    if (session.policy === undefined) throw new Error('Resolved prompt sections are required for model mode');
    const tools = readToolNames.filter((tool) => session.allowsTool(tool));
    const canQuery = tools.includes('run_sql');
    const [catalog, preview] = await Promise.all([
      canQuery && session.policy.sections.catalog.trim() ? this.catalogFor(session.user) : '',
      context.preview && canQuery ? fastPreview(session, this.tools, context.preview) : '',
    ]);
    return buildPrompt({
      question: context.question,
      history: context.history,
      role: session.user.role,
      tools,
      actionTools: context.actionTools,
      catalog,
      preview,
      sections: session.policy.sections,
      ...(session.policy.prompt ? { prompt: session.policy.prompt } : {}),
    });
  }

  private async catalogFor(user: UserContext): Promise<string> {
    const [views, terms] = await Promise.all([this.catalog.render(), this.vocabulary.termsFor(user)]);
    return [views, renderKnownNames(terms)].filter((part) => part.length > 0).join('\n');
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

  private parse(finalResponse: string): Pick<Answer, 'answer' | 'speech' | 'evidence' | 'followUps'> {
    try {
      return ModelOutput.parse(JSON.parse(finalResponse));
    } catch {
      throw new ModelOutputError();
    }
  }
}
