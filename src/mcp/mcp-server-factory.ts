import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ActionToolRegistry, toCallToolResult } from './action-tool-registry.js';
import { CHART_TOOL, CHART_TOOL_DESCRIPTION, chartRequestSchema } from './charts/chart-spec.js';
import type { InvestigationSession } from './investigation-session.js';
import { InvestigationTools } from './investigation-tools.js';
import { PERSON_KPIS_TOOL } from '../ai/role-policy.js';
import { PersonKpiTools } from './person-kpi-tools.js';

const SERVER_NAME = 'lighthouse-analytics';
const SERVER_VERSION = '1.0.0';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

@Injectable()
export class McpServerFactory {
  constructor(
    private readonly tools: InvestigationTools,
    private readonly actions: ActionToolRegistry,
    private readonly personKpis: PersonKpiTools,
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
    if (session.allowsTool(CHART_TOOL)) server.registerTool(
      CHART_TOOL,
      { description: CHART_TOOL_DESCRIPTION, inputSchema: chartRequestSchema },
      async (request) => toCallToolResult(await this.tools.buildChart(session, request)),
    );
    if (session.allowsTool('get_evidence')) server.registerTool(
      'get_evidence',
      {
        description: 'Fetch the rows of an analytics view by id',
        inputSchema: { view: z.string().min(1).max(100), ids: z.array(z.string().max(64)).max(50) },
      },
      async ({ view, ids }) => toCallToolResult(await this.tools.getEvidence(session, view, ids)),
    );
    if (this.personKpis.available(session)) server.registerTool(
      PERSON_KPIS_TOOL,
      {
        description:
          'Read the KPIs of one person as the Training dashboard shows them (headline, status counts and the cards req, impl, rate, hours, avg, dist, part, status, comp; value null means N/A). Reads the selected scenario. Find the personId with run_sql over analytics.people first. Optional from and to limit the reporting period.',
        inputSchema: { personId: z.string().uuid(), from: z.string().regex(ISO_DATE).optional(), to: z.string().regex(ISO_DATE).optional() },
      },
      async (input) => toCallToolResult(await this.personKpis.personKpis(session, input)),
    );
    this.actions.register(server, session);
    return server;
  }
}
