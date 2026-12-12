import type { ModelReasoningEffort } from '@openai/codex-sdk';

export const MODEL_TIERS = ['light', 'standard', 'deep'] as const;

export type ModelTier = (typeof MODEL_TIERS)[number];

export const REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'] as const satisfies readonly ModelReasoningEffort[];

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export interface ModelRoute {
  readonly model: string;
  readonly effort: ReasoningEffort;
}

export type ModelRoutes = Readonly<Record<ModelTier, ModelRoute>>;

export const DEFAULT_MODEL_ROUTES = 'light=gpt-6.1-terra:low,standard=gpt-6.2-sol:medium,deep=gpt-6.2-astra:high';

const ROUTE_PATTERN = /^(?<tier>[a-z]+)=(?<model>[A-Za-z0-9._-]{1,128}):(?<effort>[a-z]+)$/;
const VARIABLE = 'LIGHTHOUSE_AI_ROUTES';

function isTier(value: string): value is ModelTier {
  return (MODEL_TIERS as readonly string[]).includes(value);
}

function isEffort(value: string): value is ReasoningEffort {
  return (REASONING_EFFORTS as readonly string[]).includes(value);
}

function parseEntry(entry: string): [ModelTier, ModelRoute] {
  const groups = ROUTE_PATTERN.exec(entry)?.groups;
  const tier = groups?.tier ?? '';
  const model = groups?.model ?? '';
  const effort = groups?.effort ?? '';
  if (!isTier(tier) || !isEffort(effort)) {
    throw new Error(`${VARIABLE} entries must be tier=model:effort with tier in ${MODEL_TIERS.join('|')} and effort in ${REASONING_EFFORTS.join('|')}`);
  }
  return [tier, { model, effort }];
}

export function parseModelRoutes(value: string | undefined): ModelRoutes {
  const entries = (value || DEFAULT_MODEL_ROUTES).split(',').map((entry) => parseEntry(entry.trim()));
  const routes = new Map(entries);
  if (routes.size !== entries.length) throw new Error(`${VARIABLE} must not repeat a tier`);
  const missing = MODEL_TIERS.filter((tier) => !routes.has(tier));
  if (missing.length > 0) throw new Error(`${VARIABLE} is missing the tiers ${missing.join(', ')}`);
  return Object.fromEntries(routes) as Record<ModelTier, ModelRoute>;
}
