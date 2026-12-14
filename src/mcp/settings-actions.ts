import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ActionRunner, fieldsOf, rejected } from './action-runner.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';

const APPROVERS_PATH = '/api/learning/approvers';

export interface ApproverChange {
  readonly stage: 'TRAINING' | 'FINANCE';
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

const approvers = z.object({ training: z.array(z.string()), finance: z.array(z.string()) });

@Injectable()
export class SettingsActions {
  constructor(private readonly runner: ActionRunner) {}

  updateNotificationSettings(session: InvestigationSession, transitionFrequency: 'IMMEDIATE' | 'DAILY'): Promise<ToolResult> {
    return this.runner.run(session, 'update_notification_settings', (token) =>
      this.runner.send(session, 'update_notification_settings', transitionFrequency, {
        path: '/api/learning/notification-settings',
        token,
        body: { transitionFrequency },
      }, { method: 'PUT', summary: fieldsOf(['transitionFrequency']) }),
    );
  }

  setApprovers(session: InvestigationSession, change: ApproverChange): Promise<ToolResult> {
    return this.runner.run(session, 'set_approvers', async (token) => {
      if (change.add.length + change.remove.length === 0) return rejected('Name at least one person to add or remove');
      if (change.add.some((id) => change.remove.includes(id))) return rejected('A person cannot be added and removed at the same time');
      const current = await this.runner.read(APPROVERS_PATH, token);
      if (current.outcome !== 'success') return this.runner.refused('set_approvers', current);
      const lists = approvers.parse(current.data);
      const key = change.stage === 'TRAINING' ? 'training' : 'finance';
      const next = [...new Set([...lists[key].filter((id) => !change.remove.includes(id)), ...change.add])];
      return this.runner.send(session, 'set_approvers', change.stage, {
        path: APPROVERS_PATH,
        token,
        body: { ...lists, [key]: next },
      }, { method: 'PUT', summary: () => ({ stage: change.stage, approvers: next.length }) });
    });
  }
}
