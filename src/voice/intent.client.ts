import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { SETTINGS, type Settings, type VoiceSettings } from '../platform/config/settings.js';
import type { IntentRequest, IntentResponse } from './intent.request.js';
import { VoiceFailure, voiceFailureOf } from './voice-failure.js';

const SYSTEM_PROMPT =
  "You map one spoken command for the Lighthouse training app to an action. Speech is English or Portuguese (European or Brazilian) and comes from speech-to-text, so words may be merged, split or misheard: compare by sound, e.g. 'prosperidos' = 'pros pedidos' (para os pedidos), 'request page' = 'Requests'. Brazilian contractions: pra=para, pro=para o, pros=para os. Options are what the person can open or press right now, in the interface language, which may differ from the speech language: match meaning across languages ('requests' = 'Pedidos'). press: the person wants to go to, open or activate one of the options; give its id. ask: a question or a request for information, data, a list, a summary or an explanation. none: not understandable or nothing matches. Never pick an option that does not match what was said. Never press anything that deletes, rejects, approves, submits or sends unless the person said that action explicitly. fill: the person wants to write or search for something in one of the options marked [text field]; give its id and put in text only the words to type, without the command words and in the language that was spoken, e.g. 'search for short AI courses on LinkedIn' gives text 'short AI courses on LinkedIn'. text is null for every other action.";

const RESPONSE_FORMAT = {
  type: 'json_schema',
  json_schema: {
    name: 'voice_action',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'option', 'text'],
      properties: {
        action: { type: 'string', enum: ['press', 'fill', 'ask', 'none'] },
        option: { type: ['string', 'null'] },
        text: { type: ['string', 'null'] },
      },
    },
  },
} as const;

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
});

const MAX_FILL_CHARACTERS = 200;

const ModelAnswerSchema = z.object({
  action: z.enum(['press', 'fill', 'ask', 'none']),
  option: z.string().nullable(),
  text: z.string().trim().max(MAX_FILL_CHARACTERS).nullish(),
});

@Injectable()
export class IntentClient {
  private readonly voice: VoiceSettings;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.voice = settings.voice;
  }

  async resolve(apiKey: string, request: IntentRequest): Promise<IntentResponse | undefined> {
    const response = await this.post(apiKey, request);
    if (!response.ok) {
      await response.body?.cancel();
      throw new VoiceFailure('failed', response.status);
    }
    const completion = CompletionSchema.safeParse(await this.json(response));
    if (!completion.success) throw new VoiceFailure('failed', response.status);
    return answerOf(completion.data.choices[0]?.message.content ?? null, request);
  }

  private async post(apiKey: string, request: IntentRequest): Promise<Response> {
    try {
      return await fetch(`${this.voice.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          model: this.voice.intent.model,
          temperature: 0,
          response_format: RESPONSE_FORMAT,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: JSON.stringify({ speech: request.speech, options: request.options }) },
          ],
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.voice.intent.timeoutMs),
      });
    } catch (error) {
      throw voiceFailureOf(error);
    }
  }

  private async json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch (error) {
      throw voiceFailureOf(error);
    }
  }
}

function answerOf(content: string | null, request: IntentRequest): IntentResponse | undefined {
  const answer = ModelAnswerSchema.safeParse(parsedContent(content));
  if (!answer.success) return undefined;
  const { action, option, text } = answer.data;
  if (action === 'ask' || action === 'none') return { action, option: null, text: null };
  if (!request.options.some((candidate) => candidate.id === option)) return undefined;
  if (action === 'press') return { action, option, text: null };
  return text ? { action, option, text } : undefined;
}

function parsedContent(content: string | null): unknown {
  if (content === null) return undefined;
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}
