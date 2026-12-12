import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AnswerPlanner } from '../../src/ai/answer-planner.js';
import type { DataFreshness } from '../../src/ai/data-freshness.js';
import type { InvestigationLimiter } from '../../src/ai/investigation-limiter.js';
import { InvestigationService } from '../../src/ai/investigation.service.js';
import type { McpSessionStore } from '../../src/mcp/mcp-session-store.js';
import type { Role, UserContext } from '../../src/platform/auth/user-context.js';
import type { Settings } from '../../src/platform/config/settings.js';
import type { StructuredLogger } from '../../src/platform/logging/structured-logger.js';

const SCENARIO = '00000000-0000-0000-0000-000000000002';

function user(role: Role): UserContext {
  return { subject: 'subject-1', username: 'person', email: 'person@example.test', role };
}

function build() {
  const plan = vi.fn(() => {
    throw new Error('stop after planning');
  });
  const acquire = vi.fn();
  const open = vi.fn();
  const service = new InvestigationService(
    {} as Settings,
    { acquire } as unknown as InvestigationLimiter,
    { open } as unknown as McpSessionStore,
    { plan } as unknown as AnswerPlanner,
    {} as DataFreshness,
    {} as StructuredLogger,
  );
  return { service, plan, acquire, open };
}

describe('InvestigationService scenario selection', () => {
  it.each(['employee', 'manager', 'finance'] as const)('refuses a scenario for %s before any work', async (role) => {
    const { service, plan, acquire, open } = build();

    await expect(service.investigate(user(role), { question: 'Hello', history: [], scenarioId: SCENARIO })).rejects.toThrow(
      new ForbiddenException('Scenario selection is only available to Training'),
    );
    expect(plan).not.toHaveBeenCalled();
    expect(acquire).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('plans with the scenario for Training and keeps the person', async () => {
    const { service, plan } = build();

    await expect(service.investigate(user('training'), { question: 'Hello', history: [], scenarioId: SCENARIO })).rejects.toThrow(
      'stop after planning',
    );
    expect(plan).toHaveBeenCalledWith({ ...user('training'), scenarioId: SCENARIO }, expect.anything(), false);
  });

  it('plans without a scenario when none is selected', async () => {
    const { service, plan } = build();

    await expect(service.investigate(user('employee'), { question: 'Hello', history: [], scenarioId: null })).rejects.toThrow(
      'stop after planning',
    );
    expect(plan).toHaveBeenCalledWith(user('employee'), expect.anything(), false);
  });
});
