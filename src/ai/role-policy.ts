import { z } from 'zod';

export const toolNames = ['list_views', 'describe_view', 'run_sql', 'get_evidence'] as const;

export const rolePolicySchema = z.object({
  enabled: z.boolean(),
  skills: z.array(z.enum(['REMINDER', 'ACCEPT_RECOMMENDATIONS', 'CERTIFICATION_REVIEW', 'PAID_REQUEST_REVIEW', 'REQUEST_DECISIONS'])),
  model: z.string().min(1).max(128),
  prompt: z.string().max(4000),
  tools: z.array(z.enum(toolNames)).max(toolNames.length),
});

export type RolePolicy = z.infer<typeof rolePolicySchema>;
