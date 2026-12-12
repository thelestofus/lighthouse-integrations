import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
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
  constructor(private readonly tools: InvestigationTools) {}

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
    return server;
  }
}
