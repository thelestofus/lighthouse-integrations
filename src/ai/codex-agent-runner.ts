import { Inject, Injectable } from '@nestjs/common';
import { Codex, type CodexOptions, type RunResult, type ThreadOptions, type TurnOptions } from '@openai/codex-sdk';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexConfig, MCP_BEARER_ENV_VAR, threadOptions } from './codex-thread-config.js';
import { AGENT_INSTRUCTIONS, OUTPUT_SCHEMA } from './agent-instructions.js';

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
  readonly question: string;
  readonly model: string;
  readonly apiKey: string;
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
    const codex = this.createCodex({
      apiKey: input.apiKey,
      env: { PATH: process.env.PATH ?? '', HOME: home, [MCP_BEARER_ENV_VAR]: input.bearer },
      config: codexConfig(input.mcpUrl),
    });
    const thread = codex.startThread(threadOptions(input.model, workingDirectory));
    const turn = await thread.run(`${AGENT_INSTRUCTIONS}\n\nQuestion:\n${input.question}`, {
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
