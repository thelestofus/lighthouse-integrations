import { Inject, Injectable } from '@nestjs/common';
import { Codex, type CodexOptions, type RunResult, type ThreadOptions, type TurnOptions, type Usage } from '@openai/codex-sdk';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodexAuth } from '../platform/config/settings.js';
import { OUTPUT_SCHEMA, ROCKY_INSTRUCTIONS } from './agent-instructions.js';
import { streamTurn } from './codex-stream.js';
import { codexConfig, MCP_BEARER_ENV_VAR, threadOptions } from './codex-thread-config.js';
import type { ModelSelection, TokenUsage } from './investigation.types.js';

export interface CodexThreadLike {
  run(input: string, options?: TurnOptions): Promise<Pick<RunResult, 'finalResponse' | 'usage'>>;
}

export interface CodexLike {
  stream?(thread: ThreadOptions, prompt: string, signal: AbortSignal, onText: (delta: string) => void): Promise<AgentRun>;
  startThread(options?: ThreadOptions): CodexThreadLike;
}

export type CodexFactory = (options: CodexOptions) => CodexLike;

export const CODEX_FACTORY = Symbol('CODEX_FACTORY');

export const realCodexFactory: CodexFactory = (options) => ({
  startThread: (thread) => new Codex(options).startThread(thread),
  stream: (thread, prompt, signal, onText) => streamTurn(options, thread, prompt, signal, onText),
});

export interface AgentInput {
  readonly prompt: string;
  readonly tools?: readonly string[];
  readonly model: ModelSelection;
  readonly auth: CodexAuth;
  readonly mcpUrl: string;
  readonly bearer: string;
  readonly signal: AbortSignal;
  readonly onText?: (delta: string) => void;
}

export interface AgentRun {
  readonly finalResponse: string;
  readonly usage: TokenUsage | null;
}

function usageOf(usage: Usage | null): TokenUsage | null {
  return usage === null
    ? null
    : {
        inputTokens: usage.input_tokens,
        cachedInputTokens: usage.cached_input_tokens,
        outputTokens: usage.output_tokens,
        reasoningOutputTokens: usage.reasoning_output_tokens,
      };
}

@Injectable()
export class CodexAgentRunner {
  constructor(@Inject(CODEX_FACTORY) private readonly createCodex: CodexFactory) {}

  async run(input: AgentInput): Promise<AgentRun> {
    const workspace = await mkdtemp(join(tmpdir(), 'lighthouse-agent-'));
    try {
      const workingDirectory = join(workspace, 'work');
      const home = join(workspace, 'home');
      const instructions = join(workspace, 'rocky.md');
      await Promise.all([mkdir(workingDirectory), mkdir(home), writeFile(instructions, ROCKY_INSTRUCTIONS)]);
      return await this.runThread(input, workingDirectory, home, instructions);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  }

  private async runThread(input: AgentInput, workingDirectory: string, home: string, instructions: string): Promise<AgentRun> {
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
      config: { ...codexConfig(input.mcpUrl, localChatGpt, input.tools), model_instructions_file: instructions },
    });
    const config = threadOptions(input.model.model, workingDirectory, input.model.effort);
    if (input.onText && codex.stream) return codex.stream(config, input.prompt, input.signal, input.onText);
    const thread = codex.startThread(config);
    const turn = await thread.run(input.prompt, {
      outputSchema: OUTPUT_SCHEMA,
      signal: input.signal,
    });
    return { finalResponse: turn.finalResponse, usage: usageOf(turn.usage) };
  }
}
