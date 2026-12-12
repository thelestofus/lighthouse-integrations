import { Inject, Injectable } from '@nestjs/common';
import { Codex, type CodexOptions, type RunResult, type ThreadOptions, type TurnOptions } from '@openai/codex-sdk';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Role } from '../platform/auth/user-context.js';
import type { CodexAuth } from '../platform/config/settings.js';
import { codexConfig, MCP_BEARER_ENV_VAR, threadOptions } from './codex-thread-config.js';
import { OUTPUT_SCHEMA } from './agent-instructions.js';
import { buildPrompt } from './agent-prompt.js';
import type { ConversationTurn } from './investigation.types.js';

export interface CodexThreadLike {
  run(input: string, options?: TurnOptions): Promise<Pick<RunResult, 'finalResponse' | 'usage'>>;
}

export interface CodexLike {
  startThread(options?: ThreadOptions): CodexThreadLike;
}

export type CodexFactory = (options: CodexOptions) => CodexLike;

export const CODEX_FACTORY = Symbol('CODEX_FACTORY');

export const realCodexFactory: CodexFactory = (options) => new Codex(options);

export interface AgentInput {
  readonly prompt?: string;
  readonly tools?: readonly string[];
  readonly question: string;
  readonly history: readonly ConversationTurn[];
  readonly role: Role;
  readonly model: string;
  readonly auth: CodexAuth;
  readonly mcpUrl: string;
  readonly bearer: string;
  readonly signal: AbortSignal;
}

export interface AgentRun {
  readonly finalResponse: string;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number } | null;
}

@Injectable()
export class CodexAgentRunner {
  constructor(@Inject(CODEX_FACTORY) private readonly createCodex: CodexFactory) {}

  async run(input: AgentInput): Promise<AgentRun> {
    const workspace = await mkdtemp(join(tmpdir(), 'lighthouse-agent-'));
    try {
      const workingDirectory = join(workspace, 'work');
      const home = join(workspace, 'home');
      await Promise.all([mkdir(workingDirectory), mkdir(home)]);
      return await this.runThread(input, workingDirectory, home);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  }

  private async runThread(input: AgentInput, workingDirectory: string, home: string): Promise<AgentRun> {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: home, [MCP_BEARER_ENV_VAR]: input.bearer };
    const auth = input.auth;
    const localChatGpt = 'codexHome' in auth;
    const options: CodexOptions = localChatGpt
      ? {
          codexPathOverride: fileURLToPath(new URL('../../scripts/local-chatgpt', import.meta.url)),
          env: { ...env, CODEX_HOME: auth.codexHome },
        }
      : { apiKey: auth.apiKey, env };
    const codex = this.createCodex({
      ...options,
      config: codexConfig(input.mcpUrl, localChatGpt, input.tools),
    });
    const thread = codex.startThread(threadOptions(input.model, workingDirectory));
    const turn = await thread.run(buildPrompt(input), {
      outputSchema: OUTPUT_SCHEMA,
      signal: input.signal,
    });
    return {
      finalResponse: turn.finalResponse,
      usage:
        turn.usage === null
          ? null
          : { inputTokens: turn.usage.input_tokens, outputTokens: turn.usage.output_tokens },
    };
  }
}
