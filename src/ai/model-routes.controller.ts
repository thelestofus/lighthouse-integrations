import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { ServiceAuthGuard } from '../platform/auth/internal-auth.guard.js';
import { MODEL_TIERS, type ModelRoute, type ModelTier } from '../platform/config/model-routes.js';
import { SETTINGS, type Settings } from '../platform/config/settings.js';

export interface ModelRouteView extends ModelRoute {
  readonly tier: ModelTier;
}

@Controller('internal/ai/routes')
@UseGuards(ServiceAuthGuard)
export class ModelRoutesController {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  @Get()
  list(): ModelRouteView[] {
    return MODEL_TIERS.map((tier) => ({ tier, ...this.settings.ai.routes[tier] }));
  }
}
