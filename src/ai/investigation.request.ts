import { BadRequestException } from '@nestjs/common';
import { rolePolicySchema } from './role-policy.js';
import { z } from 'zod';

const MAX_HISTORY_TURNS = 6;

const ConversationTurnSchema = z.object({
  question: z.string().min(1).max(2000),
  answer: z.string().max(8000),
});

const InvestigationRequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  policy: rolePolicySchema.optional(),
  history: z.array(ConversationTurnSchema).max(MAX_HISTORY_TURNS).default([]),
});

export type InvestigationRequest = z.infer<typeof InvestigationRequestSchema>;

export function parseInvestigationRequest(body: unknown): InvestigationRequest {
  const parsed = InvestigationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException('question is required and must have 1 to 2000 characters');
  }
  return parsed.data;
}
