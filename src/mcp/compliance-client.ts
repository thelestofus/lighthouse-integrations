import { Inject, Injectable } from '@nestjs/common';
import { SETTINGS, type Settings } from '../platform/config/settings.js';
import { sendJson, type LearningResult } from './learning-client.js';

@Injectable()
export class ComplianceClient {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  get configured(): boolean {
    return this.settings.ai.complianceUrl !== undefined;
  }

  async get(path: string, token: string): Promise<LearningResult> {
    const base = this.settings.ai.complianceUrl;
    if (base === undefined) return { outcome: 'failed', status: 0, body: { error: 'Compliance is not configured' } };
    return sendJson(base, 'GET', { path, token, body: undefined });
  }
}
