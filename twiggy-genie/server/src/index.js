import { closeAllAgentConversations } from './agent/conversationStore.js';
import { createApp } from './app.js';
import { config } from './config/env.js';
import { closePool } from './db/pool.js';
import { closeAllMcpSessions } from './mcp/mcpRouter.js';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`Twiggy Genie Commerce API & MCP server listening on http://localhost:${config.port}`);
  console.log(`Streamable HTTP MCP endpoint: http://localhost:${config.port}/mcp`);
});

async function shutdown() {
  await closeAllAgentConversations();
  await closeAllMcpSessions();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
