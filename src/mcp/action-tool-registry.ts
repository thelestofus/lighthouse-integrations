import { Injectable } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { ActionToolName } from '../ai/role-policy.js';
import { ActionRunner } from './action-runner.js';
import { ActionTools } from './action-tools.js';
import { CatalogActions } from './catalog-actions.js';
import { CertificationFiles, certificationIds } from './certification-files.js';
import { IfcamTools } from './ifcam-tools.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';
import { SelfServiceActions } from './self-service-actions.js';
import { SettingsActions } from './settings-actions.js';

const ON_REQUEST = 'Runs in Lighthouse with the permissions of the person asking. Use only when they explicitly asked for it.';
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const courseId = z.string().min(1).max(40);
const personIds = z.array(z.string().uuid()).max(50);
const comment = z.string().max(2000).optional();
const money = z.number().min(0).max(9999999999);
const courseFields = {
  provider: z.string().min(1).max(100).optional(),
  category: z.string().min(1).max(100).optional(),
  durationHours: z.number().min(0).max(999999).optional(),
  externalUrl: z.string().url().max(2000).optional(),
  description: z.string().max(4000).optional(),
};

export function toCallToolResult(result: ToolResult): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(result.payload) }],
    isError: result.outcome !== 'success',
  };
}

type Offered = (tool: ActionToolName) => boolean;

function about(description: string): string {
  return `${description} ${ON_REQUEST}`;
}

@Injectable()
export class ActionToolRegistry {
  constructor(
    private readonly runner: ActionRunner,
    private readonly decisions: ActionTools,
    private readonly selfService: SelfServiceActions,
    private readonly catalog: CatalogActions,
    private readonly settings: SettingsActions,
    private readonly files: CertificationFiles,
    private readonly ifcam: IfcamTools,
  ) {}

  register(server: McpServer, session: InvestigationSession): void {
    const offered = (tool: ActionToolName) => this.runner.available(session, tool);
    this.registerDecisions(server, session, offered);
    this.registerSelfService(server, session, offered);
    this.registerCatalog(server, session, offered);
    this.registerSettings(server, session, offered);
    if (this.runner.available(session, 'review_certification_files')) server.registerTool(
      'review_certification_files',
      {
        description: 'Read uploaded certification files and compare name, issuer, holder and dates against registration. Select matching IDs with has_evidence_file first. Batch up to 10 IDs. Missing fields or differences need human review. This does not authenticate or validate certificates.',
        inputSchema: { certificationIds },
      },
      async (input) => toCallToolResult(await this.files.review(session, input.certificationIds)),
    );
    if (this.runner.available(session, 'get_ifcam_sync')) server.registerTool(
      'get_ifcam_sync',
      {
        description: 'Read the latest IFCAM sync for the selected scenario and compare it with the preceding run. Use for existing results, exceptions, comparison or CSV downloads. The app attaches the chart and both authenticated CSV buttons. Never run a new sync for these requests.',
        inputSchema: {},
      },
      async () => toCallToolResult(await this.ifcam.latest(session)),
    );
    if (offered('run_ifcam_sync')) server.registerTool(
      'run_ifcam_sync',
      {
        description: about('Run one NEW IFCAM directory sync in the selected scenario. Only for explicit requests to execute now. For history, analysis or downloads only, use get_ifcam_sync. The result includes comparison and exception counts. Highlight issues to review. The app shows charts and CSV buttons automatically. Never invent file links or repeat the action after a timeout.'),
        inputSchema: {},
      },
      async () => toCallToolResult(await this.ifcam.run(session)),
    );
  }

  private registerDecisions(server: McpServer, session: InvestigationSession, offered: Offered): void {
    if (offered('decide_request')) server.registerTool(
      'decide_request',
      {
        description: about('Approve or reject one training request waiting for the role of the person asking.'),
        inputSchema: { requestId: z.string().min(1).max(64), decision: z.enum(['APPROVE', 'REJECT']), comment },
      },
      async (input) => toCallToolResult(await this.decisions.decideRequest(session, input)),
    );
    if (offered('decide_certification')) server.registerTool(
      'decide_certification',
      {
        description: about('Validate or reject one certification waiting for validation.'),
        inputSchema: { certificationId: z.string().min(1).max(64), decision: z.enum(['VALIDATE', 'REJECT']), comment },
      },
      async (input) => toCallToolResult(await this.decisions.decideCertification(session, input)),
    );
    if (offered('accept_recommendations')) server.registerTool(
      'accept_recommendations',
      {
        description: about('Accept recommended courses by assignment id.'),
        inputSchema: { assignmentIds: z.array(z.string().min(1).max(64)).min(1).max(20) },
      },
      async ({ assignmentIds }) => toCallToolResult(await this.decisions.acceptRecommendations(session, assignmentIds)),
    );
    if (offered('enrol_course')) server.registerTool(
      'enrol_course',
      {
        description: about('Enrol the person asking in one free catalogue course they can self-enrol in (analytics.courses.can_self_enrol).'),
        inputSchema: { courseId },
      },
      async (input) => toCallToolResult(await this.decisions.enrolCourse(session, input.courseId)),
    );
    if (offered('send_reminder')) server.registerTool(
      'send_reminder',
      {
        description: about('Send a team reminder. For an explicit request to remind ALL direct reports with overdue training, use allOverduePeople with the exact current distinct person count and omit recipients. This resolves the entire group and batches automatically. Never use for a subset, filtered audience or exclusions. For selected people supply recipients only.'),
        inputSchema: {
          dueBy: date,
          message: z.string().min(1).max(1000),
          allOverduePeople: z.number().int().min(1).max(250).optional(),
          recipients: z.array(z.object({ personId: z.string().uuid(), courseIds: z.array(z.string().min(1).max(64)).min(1).max(50) })).min(1).max(50).optional(),
        },
      },
      async (input) => toCallToolResult(await this.decisions.sendReminder(session, input)),
    );
  }

  private registerSelfService(server: McpServer, session: InvestigationSession, offered: Offered): void {
    if (offered('mark_notifications_read')) server.registerTool(
      'mark_notifications_read',
      {
        description: about('Mark notifications of the person asking as read: every unread one when notificationIds is omitted, otherwise only the listed ones. Returns how many were marked.'),
        inputSchema: { notificationIds: z.array(z.string().uuid()).min(1).max(100).optional() },
      },
      async (input) => toCallToolResult(await this.selfService.markNotificationsRead(session, input.notificationIds)),
    );
    if (offered('request_training')) server.registerTool(
      'request_training',
      {
        description: about('Send a training request for one catalogue course for the person asking, with the justification they gave. Returns the request id.'),
        inputSchema: { courseId, justification: z.string().min(1).max(2000) },
      },
      async (input) => toCallToolResult(await this.selfService.requestTraining(session, input)),
    );
    if (offered('register_certification')) server.registerTool(
      'register_certification',
      {
        description: about('Register a certification of the person asking with an evidence reference (a credential id or URL they gave). Files cannot be attached here. Returns the certification id.'),
        inputSchema: {
          name: z.string().min(1).max(200),
          issuer: z.string().min(1).max(200),
          obtainedDate: date,
          expirationDate: date,
          roleRelevant: z.boolean(),
          evidenceReference: z.string().min(1).max(500),
          paid: z.boolean().optional(),
          costEur: money.optional(),
          justification: z.string().max(1000).optional(),
          renewsCertificationId: z.string().min(1).max(100).optional(),
        },
      },
      async (input) => toCallToolResult(await this.selfService.registerCertification(session, input)),
    );
  }

  private registerCatalog(server: McpServer, session: InvestigationSession, offered: Offered): void {
    if (this.runner.available(session, 'list_learning_paths')) server.registerTool(
      'list_learning_paths',
      {
        description: 'List learning paths with ordered modules to compare or recommend. Optional personId (analytics.people.person_id) includes assignments, deadlines and progress for one visible person. For a recommendation only, never assign. Search by title or path ID, pages start at zero.',
        inputSchema: { query: z.string().max(160).optional(), personId: z.string().uuid().optional(), page: z.number().int().nonnegative().optional() },
      },
      async (input) => toCallToolResult(await this.catalog.listPaths(session, input)),
    );
    if (offered('create_path')) server.registerTool(
      'create_path',
      {
        description: about('Create one learning path from active analytics.courses in the requested order. Verify IDs and duration_hours with run_sql. If choosing courses for the user, propose the title, ordered course IDs, mandatory flags and total time first, then wait for confirmation. Never count unknown durations as zero. A proposal alone does not authorize creation. Include at least one mandatory module. Creation enrolls nobody. Use assign_path separately only when explicitly requested.'),
        inputSchema: {
          title: z.string().trim().min(1).max(160),
          modules: z.array(z.object({ courseId, mandatory: z.boolean() })).min(1).max(100),
        },
      },
      async (input) => toCallToolResult(await this.catalog.createPath(session, input)),
    );
    if (offered('assign_path')) server.registerTool(
      'assign_path',
      {
        description: about('Assign one existing learning path to one person. First use list_learning_paths for the exact pathId and revision. Resolve the person via analytics.people, ask if ambiguous. Use either an explicit targetDate or daysFromToday for a relative deadline. Ask if missing. A manager can assign only to direct reports. If created is false the original assignment is unchanged.'),
        inputSchema: {
          pathId: z.string().min(1).max(100), revision: z.number().int().nonnegative(), personId: z.string().uuid(),
          targetDate: date.optional(), daysFromToday: z.number().int().nonnegative().max(36500).optional(),
        },
      },
      async (input) => toCallToolResult(await this.catalog.assignPath(session, input)),
    );
    if (offered('assign_course')) server.registerTool(
      'assign_course',
      {
        description: about('Assign one active catalogue course to people (ids from analytics.people.person_id) as MANDATORY with a target date, or as RECOMMENDED.'),
        inputSchema: { courseId, personIds: personIds.min(1), type: z.enum(['MANDATORY', 'RECOMMENDED']), targetDate: date.optional() },
      },
      async (input) => toCallToolResult(await this.catalog.assignCourse(session, input)),
    );
    if (offered('create_course')) server.registerTool(
      'create_course',
      {
        description: about('Create a catalogue course. An active course needs a provider and an external URL.'),
        inputSchema: { courseId, title: z.string().min(1).max(300), costEur: money, active: z.boolean(), ...courseFields },
      },
      async (input) => toCallToolResult(await this.catalog.createCourse(session, input)),
    );
    if (offered('update_course')) server.registerTool(
      'update_course',
      {
        description: about('Change fields of one catalogue course, such as its price (costEur), title or active state. Send only the fields the person asked to change; the others keep their current value.'),
        inputSchema: { courseId, title: z.string().min(1).max(300).optional(), costEur: money.optional(), active: z.boolean().optional(), ...courseFields },
      },
      async (input) => toCallToolResult(await this.catalog.updateCourse(session, input)),
    );
    if (offered('deactivate_course')) server.registerTool(
      'deactivate_course',
      {
        description: about('Deactivate one catalogue course so nobody can enrol in it or request it any more.'),
        inputSchema: { courseId },
      },
      async (input) => toCallToolResult(await this.catalog.deactivateCourse(session, input.courseId)),
    );
  }

  private registerSettings(server: McpServer, session: InvestigationSession, offered: Offered): void {
    if (offered('update_notification_settings')) server.registerTool(
      'update_notification_settings',
      {
        description: about('Set how Training receives notifications of obligation changes: IMMEDIATE or a DAILY digest.'),
        inputSchema: { transitionFrequency: z.enum(['IMMEDIATE', 'DAILY']) },
      },
      async (input) => toCallToolResult(await this.settings.updateNotificationSettings(session, input.transitionFrequency)),
    );
    if (offered('set_approvers')) server.registerTool(
      'set_approvers',
      {
        description: about('Add or remove approvers (ids from analytics.people.person_id) of the TRAINING or FINANCE stage of training requests. People not named keep their role.'),
        inputSchema: { stage: z.enum(['TRAINING', 'FINANCE']), add: personIds.default([]), remove: personIds.default([]) },
      },
      async (input) => toCallToolResult(await this.settings.setApprovers(session, input)),
    );
  }
}
