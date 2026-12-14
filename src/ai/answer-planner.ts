import { BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ActionTools } from '../mcp/action-tools.js';
import type { UserContext } from '../platform/auth/user-context.js';
import { DEFAULT_AI_MAX_TOOL_CALLS, SETTINGS, type Settings } from '../platform/config/settings.js';
import { CLOCK, type Clock } from '../platform/time/clock.js';
import { DeterministicAnswerer } from './deterministic/deterministic-answerer.js';
import type { InvestigationRequest } from './investigation.request.js';
import type { InvestigationAnswerer, InvestigationRoute, ModelSelection, PreviewQuery } from './investigation.types.js';
import { ModelAnswerer } from './model-answerer.js';
import { selectPreview } from './prompts/fast-preview.js';
import { SECTIONS_REQUIREMENT, type ActionToolName } from './role-policy.js';
import { routeQuestion } from './routing/question-router.js';

export const AUTO_MODEL = 'auto';
export const DEFAULT_MODEL = 'default';
export const DETERMINISTIC_MODEL = 'deterministic';

export interface AnswerPlan {
  readonly answerer: InvestigationAnswerer;
  readonly actionTools: readonly ActionToolName[];
  readonly model?: ModelSelection;
  readonly route?: InvestigationRoute;
  readonly preview?: PreviewQuery;
}

@Injectable()
export class AnswerPlanner {
  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly deterministic: DeterministicAnswerer,
    private readonly model: ModelAnswerer,
    private readonly actions: ActionTools,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  plan(user: UserContext, request: InvestigationRequest, hasUserToken: boolean): AnswerPlan {
    const actionTools = this.actions.availableFor(user.role, request.policy, hasUserToken);
    const selected = request.policy?.model ?? DEFAULT_MODEL;
    switch (selected) {
      case DETERMINISTIC_MODEL:
        return { answerer: this.deterministic, actionTools };
      case DEFAULT_MODEL:
        return this.defaultPlan(user, request, actionTools);
      case AUTO_MODEL:
        return this.autoPlan(user, request, actionTools);
      default:
        return this.modelPlan({ model: selected }, actionTools);
    }
  }

  private defaultPlan(user: UserContext, request: InvestigationRequest, actionTools: readonly ActionToolName[]): AnswerPlan {
    if (!this.settings.ai.auth) return { answerer: this.deterministic, actionTools };
    if (request.policy === undefined) throw new BadRequestException(SECTIONS_REQUIREMENT);
    const model = this.settings.ai.model;
    const preview = this.preview(user, request);
    if (preview && this.route(user, request, actionTools).tier !== 'deep') {
      return { ...this.modelPlan({ model, effort: 'low' }, actionTools), preview };
    }
    return this.modelPlan({ model }, actionTools);
  }

  private preview(user: UserContext, request: InvestigationRequest): PreviewQuery | undefined {
    const { fastMode, limits } = this.settings.ai;
    if (!fastMode || limits.maxToolCalls < DEFAULT_AI_MAX_TOOL_CALLS || !request.policy?.tools.includes('run_sql')) return undefined;
    return selectPreview(user.role, request);
  }

  private route(user: UserContext, request: InvestigationRequest, actionTools: readonly ActionToolName[]) {
    return routeQuestion({
      question: request.question,
      history: request.history,
      user,
      policy: request.policy,
      actionTools,
      today: this.clock.now(),
      modelAvailable: this.settings.ai.auth !== undefined,
    });
  }

  private autoPlan(user: UserContext, request: InvestigationRequest, actionTools: readonly ActionToolName[]): AnswerPlan {
    const { tier, reasons } = this.route(user, request, actionTools);
    if (tier === 'deterministic') {
      return { answerer: this.deterministic, actionTools, route: { tier, model: null, effort: null, reasons } };
    }
    const configured = this.settings.ai.routes[tier];
    const preview = tier === 'deep' ? undefined : this.preview(user, request);
    const effort = preview && configured.effort !== 'minimal' ? 'low' : configured.effort;
    const model = configured.model;
    return {
      ...this.modelPlan({ model, effort }, actionTools),
      route: { tier, model, effort, reasons },
      ...(preview ? { preview } : {}),
    };
  }

  private modelPlan(model: ModelSelection, actionTools: readonly ActionToolName[]): AnswerPlan {
    if (!this.settings.ai.auth) throw new ServiceUnavailableException('Model authentication is unavailable');
    return { answerer: this.model, actionTools, model };
  }
}
