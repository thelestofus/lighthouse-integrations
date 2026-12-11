import { Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Response } from 'express';
import { McpBearerGuard, type McpRequest } from './mcp-bearer.guard.js';
import { McpServerFactory } from './mcp-server-factory.js';

@Controller('internal/mcp')
@UseGuards(McpBearerGuard)
export class McpController {
  constructor(private readonly servers: McpServerFactory) {}

  @Post()
  @HttpCode(200)
  async handle(@Req() request: McpRequest, @Res() response: Response): Promise<void> {
    const server = this.servers.create(request.investigationSession);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    response.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request, response, request.body);
  }
}
