import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { ActionTools } from './action-tools.js';
import type { InvestigationSession } from './investigation-session.js';
import { InvestigationTools, type ToolResult } from './investigation-tools.js';

const SERVER_NAME = 'lighthouse-analytics';
const SERVER_VERSION = '1.0.0';

function toCallToolResult(result: ToolResult): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(result.payload) }],
    isError: result.outcome !== 'success',
  };
}

@Injectable()
export class McpServerFactory {
  constructor(
    private readonly tools: InvestigationTools,
    private readonly actions: ActionTools,
  ) {}

  create(session: InvestigationSession): McpServer {
    const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
    if (session.allowsTool('list_views')) server.registerTool(
      'list_views',
      { description: 'List the analytics views with their columns' },
      async () => toCallToolResult(await this.tools.listViews(session)),
    );
    if (session.allowsTool('describe_view')) server.registerTool(
      'describe_view',
      {
        description: 'Describe one analytics view: description and columns',
        inputSchema: { name: z.string().min(1).max(100) },
      },
      async ({ name }) => toCallToolResult(await this.tools.describeView(session, name)),
    );
    if (session.allowsTool('run_sql')) server.registerTool(
      'run_sql',
      {
        description: 'Run one read-only SELECT over the analytics views',
        inputSchema: { sql: z.string().min(1).max(8000) },
      },
      async ({ sql }) => toCallToolResult(await this.tools.runSql(session, sql)),
    );
    if (session.allowsTool('get_evidence')) server.registerTool(
      'get_evidence',
      {
        description: 'Fetch the rows of an analytics view by id',
        inputSchema: { view: z.string().min(1).max(100), ids: z.array(z.string().max(64)).max(50) },
      },
      async ({ view, ids }) => toCallToolResult(await this.tools.getEvidence(session, view, ids)),
    );
    this.registerActions(server, session);
    return server;
  }

  private registerActions(server: McpServer, session: InvestigationSession): void {
    const comment = z.string().max(2000).optional();
    if (this.actions.available(session, 'decide_request')) server.registerTool(
      'decide_request',
      {
        description: 'Approve or reject one training request waiting for the role of the person asking. Runs with their permissions. Use only when they explicitly asked for this decision.',
        inputSchema: { requestId: z.string().min(1).max(64), decision: z.enum(['APPROVE', 'REJECT']), comment },
      },
      async (input) => toCallToolResult(await this.actions.decideRequest(session, input)),
    );
    if (this.actions.available(session, 'decide_certification')) server.registerTool(
      'decide_certification',
      {
        description: 'Validate or reject one certification waiting for validation. Runs with the permissions of the person asking. Use only when they explicitly asked for this decision.',
        inputSchema: { certificationId: z.string().min(1).max(64), decision: z.enum(['VALIDATE', 'REJECT']), comment },
      },
      async (input) => toCallToolResult(await this.actions.decideCertification(session, input)),
    );
    if (this.actions.available(session, 'accept_recommendations')) server.registerTool(
      'accept_recommendations',
      {
        description: 'Accept recommended courses by assignment id. Runs with the permissions of the person asking. Use only when they explicitly asked to accept them.',
        inputSchema: { assignmentIds: z.array(z.string().min(1).max(64)).min(1).max(20) },
      },
      async ({ assignmentIds }) => toCallToolResult(await this.actions.acceptRecommendations(session, assignmentIds)),
    );
    if (this.actions.available(session, 'enrol_course')) server.registerTool(
      'enrol_course',
      {
        description: 'Enrol the person asking in one free catalogue course they can self-enrol in (analytics.courses.can_self_enrol). Runs with their permissions. Use only when they explicitly asked to enrol in that course.',
        inputSchema: { courseId: z.string().min(1).max(40) },
      },
      async ({ courseId }) => toCallToolResult(await this.actions.enrolCourse(session, courseId)),
    );
    if (this.actions.available(session, 'send_reminder')) server.registerTool(
      'send_reminder',
      {
        description: 'Send a reminder to people of the team about their courses. Runs with the permissions of the manager asking. Use only when they explicitly asked to send it.',
        inputSchema: {
          dueBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          message: z.string().min(1).max(1000),
          recipients: z.array(z.object({ personId: z.string().uuid(), courseIds: z.array(z.string().min(1).max(64)).min(1).max(50) })).min(1).max(50),
        },
      },
      async (input) => toCallToolResult(await this.actions.sendReminder(session, input)),
    );
  }
}
