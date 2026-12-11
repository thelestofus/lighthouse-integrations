import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const InvestigationRequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  conversationId: z.string().min(1).max(100).optional(),
});

export type InvestigationRequest = z.infer<typeof InvestigationRequestSchema>;

export function parseInvestigationRequest(body: unknown): InvestigationRequest {
  const parsed = InvestigationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException('question is required and must have 1 to 2000 characters');
  }
  return parsed.data;
}
