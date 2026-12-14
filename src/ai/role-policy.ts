import { z } from 'zod';
import { CHART_TOOL } from '../mcp/charts/chart-spec.js';
import { REPORT_TOOL } from '../reports/report-tool.js';
import { MAX_SECTION_LENGTH, PROMPT_SECTION_KEYS } from './prompts/section-keys.js';

export const readToolNames = ['list_views', 'describe_view', 'run_sql', CHART_TOOL, REPORT_TOOL, 'get_evidence'] as const;

export const actionToolNames = [
  'decide_request',
  'decide_certification',
  'accept_recommendations',
  'enrol_course',
  'send_reminder',
  'request_training',
  'register_certification',
  'mark_notifications_read',
  'assign_course',
  'assign_path',
  'create_path',
  'create_course',
  'update_course',
  'deactivate_course',
  'update_notification_settings',
  'set_approvers',
  'run_ifcam_sync',
] as const;

export const PERSON_KPIS_TOOL = 'get_person_kpis';

export const toolNames = [...readToolNames, PERSON_KPIS_TOOL, 'list_learning_paths', 'get_ifcam_sync', 'review_certification_files', ...actionToolNames] as const;

export const SECTIONS_REQUIREMENT = `policy.sections is required and must contain exactly the keys ${PROMPT_SECTION_KEYS.join(', ')}, each a string of up to ${MAX_SECTION_LENGTH} characters`;

export type ActionToolName = (typeof actionToolNames)[number];

export const rolePolicySchema = z.object({
  enabled: z.boolean(),
  skills: z.array(z.enum(['REMINDER', 'ACCEPT_RECOMMENDATIONS', 'CERTIFICATION_REVIEW', 'PAID_REQUEST_REVIEW', 'REQUEST_DECISIONS'])),
  model: z.string().min(1).max(128),
  prompt: z.string().max(4000),
  tools: z.array(z.enum(toolNames)).max(toolNames.length),
  sections: z.record(z.enum(PROMPT_SECTION_KEYS), z.string().max(MAX_SECTION_LENGTH)),
});

export type RolePolicy = z.infer<typeof rolePolicySchema>;
