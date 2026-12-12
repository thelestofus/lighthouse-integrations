import type { Role } from '../platform/auth/user-context.js';
import type { DecisionStage } from './investigation.types.js';

const DECISION_STAGES: Readonly<Partial<Record<Role, DecisionStage>>> = {
  manager: 'MANAGER',
  training: 'TRAINING',
  finance: 'FINANCE',
};

export function decisionStageOf(role: Role): DecisionStage | undefined {
  return DECISION_STAGES[role];
}
