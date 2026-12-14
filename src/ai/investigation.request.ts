import { BadRequestException } from '@nestjs/common';
import { rolePolicySchema, SECTIONS_REQUIREMENT } from './role-policy.js';
import { z } from 'zod';

const MAX_HISTORY_TURNS = 6;

const QUESTION_REQUIREMENT = 'question is required and must have 1 to 2000 characters';

const ConversationTurnSchema = z.object({
  question: z.string().min(1).max(2000),
  answer: z.string().max(8000),
});

const InvestigationRequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  scenarioId: z.guid().nullish(),
  spoken: z.boolean().optional(),
  policy: rolePolicySchema.optional(),
  history: z.array(ConversationTurnSchema).max(MAX_HISTORY_TURNS).default([]),
});

export type InvestigationRequest = z.infer<typeof InvestigationRequestSchema>;

function failureOf(error: z.ZodError): string {
  const sections = error.issues.some(({ path }) => path[0] === 'policy' && path[1] === 'sections');
  return sections ? SECTIONS_REQUIREMENT : QUESTION_REQUIREMENT;
}

export function parseInvestigationRequest(body: unknown): InvestigationRequest {
  const parsed = InvestigationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException(failureOf(parsed.error));
  }
  return parsed.data;
}
