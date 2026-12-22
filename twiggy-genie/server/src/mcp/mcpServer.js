import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTwiggyTools } from './tools/registerTools.js';

/**
 * Creates a configured Twiggy Genie MCP server instance exposing exactly
 * the eight required food-ordering tools bound to the provided request context.
 */
export function createTwiggyMcpServer(getContext) {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  registerTwiggyTools(server, getContext);
  return server;
}
