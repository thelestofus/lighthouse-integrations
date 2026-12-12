import { describe, expect, it, vi } from 'vitest';
import { ProposalBuilder } from '../../src/ai/deterministic/proposal-builder.js';
import type { AnswerContext } from '../../src/ai/investigation.types.js';
import { InvestigationSession } from '../../src/mcp/investigation-session.js';
import type { InvestigationTools } from '../../src/mcp/investigation-tools.js';
import type { UserContext } from '../../src/platform/auth/user-context.js';

describe('ProposalBuilder scenario scope', () => {
  it('reads the rows of a proposal from the baseline', async () => {
    const user: UserContext = { subject: 's', username: 'u', email: 'u@example.test', role: 'training', scenarioId: '00000000-0000-0000-0000-000000000002' };
    const session = new InvestigationSession('i', user, Number.MAX_SAFE_INTEGER, 12);
    const runSql = vi.fn(async (_session: unknown, _sql: string, _user?: UserContext) => ({ outcome: 'success', payload: { rows: [] }, count: 0 }));
    const builder = new ProposalBuilder({ runSql } as unknown as InvestigationTools, { now: () => new Date('2030-05-20T09:00:00Z') });

    await builder.build({ question: 'approve the pending requests', session, signal: new AbortController().signal } as unknown as AnswerContext);

    expect(runSql).toHaveBeenCalled();
    for (const call of runSql.mock.calls) expect(call[2]).toEqual({ subject: 's', username: 'u', email: 'u@example.test', role: 'training' });
  });
});
