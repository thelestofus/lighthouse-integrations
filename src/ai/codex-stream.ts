import type { CodexOptions, ThreadOptions } from '@openai/codex-sdk';
import { spawn } from 'node:child_process';
import { symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { OUTPUT_SCHEMA, VOICE_OUTPUT_SCHEMA } from './agent-instructions.js';
import { AnswerText } from './answer-text.js';
import type { AgentRun } from './codex-agent-runner.js';

const usageSchema = z.object({
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  outputTokens: z.number(),
  reasoningOutputTokens: z.number(),
});

const cli = createRequire(import.meta.url).resolve('@openai/codex/bin/codex.js');

export async function streamTurn(
  options: CodexOptions,
  thread: ThreadOptions,
  prompt: string,
  signal: AbortSignal,
  onText: (delta: string) => void,
  onSpeech?: (delta: string) => void,
): Promise<AgentRun> {
  const home = options.env?.HOME;
  if (!home) throw new Error('Missing isolated Codex home');
  if (options.env?.CODEX_HOME) {
    await symlink(join(options.env.CODEX_HOME, 'auth.json'), join(home, 'auth.json'));
  }
  signal.throwIfAborted();
  const child = spawn(process.execPath, [cli, 'app-server', '--stdio'], {
    cwd: thread.workingDirectory,
    env: { ...options.env, CODEX_HOME: home },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  const stop = () => {
    child.stdin.end();
    child.kill();
  };
  child.on('error', () => child.stdout.destroy());
  child.stdin.on('error', () => child.kill());
  signal.addEventListener('abort', stop, { once: true });
  const send = (payload: object) => child.stdin.write(JSON.stringify(payload) + '\n');
  const start = () => send({
    id: 3, method: 'thread/start', params: {
      cwd: thread.workingDirectory, model: thread.model, ephemeral: true,
      sandbox: thread.sandboxMode, approvalPolicy: thread.approvalPolicy,
      config: { ...options.config, web_search: thread.webSearchMode },
    },
  });
  let threadId: string | undefined;
  let messageId: string | undefined;
  let usage: AgentRun['usage'] = null;
  let finalResponse: string | undefined;
  const answer = new AnswerText(onSpeech);
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'lighthouse', version: '1.0' }, capabilities: null } });
    for await (const line of createInterface({ input: child.stdout })) {
      signal.throwIfAborted();
      const { id, method, params, result, error } = JSON.parse(line);
      if (error) throw new Error('Codex rejected the stream request');
      if (method && id !== undefined) {
        send({ id, error: { code: -32601, message: 'Unsupported client request' } });
        continue;
      }
      if (id === 1) {
        send({ method: 'initialized', params: {} });
        if (options.apiKey) send({ id: 2, method: 'account/login/start', params: { type: 'apiKey', apiKey: options.apiKey } });
        else start();
      } else if (id === 2) {
        start();
      } else if (id === 3) {
        threadId = z.string().parse(result.thread.id);
        send({
          id: 4, method: 'turn/start', params: {
            threadId, input: [{ type: 'text', text: prompt }], effort: thread.modelReasoningEffort,
            outputSchema: onSpeech ? VOICE_OUTPUT_SCHEMA : OUTPUT_SCHEMA,
          },
        });
      }
      if (!threadId || params?.threadId !== threadId) continue;
      const item = params.item;
      if (method === 'item/started' && item.type === 'agentMessage' && (!item.phase || item.phase === 'final_answer')) {
        messageId = item.id;
      } else if (method === 'item/agentMessage/delta' && messageId && params.itemId === messageId) {
        const text = answer.push(params.delta);
        if (text) onText(text);
      } else if (method === 'item/completed' && item.type === 'agentMessage' && (!item.phase || item.phase === 'final_answer')) {
        finalResponse = item.text;
      } else if (method === 'thread/tokenUsage/updated') {
        usage = usageSchema.parse(params.tokenUsage.total);
      } else if (method === 'turn/completed') {
        if (params.turn.status !== 'completed' || !finalResponse) throw new Error('Codex turn failed');
        return { finalResponse, usage };
      }
    }
    signal.throwIfAborted();
    throw new Error('Codex closed the stream early');
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    await closed;
  }
}
