import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createTwiggyMcpServer } from '../mcp/mcpServer.js';

export const TOOL_ACTIVITY_LABELS = {
  search_restaurants: 'Searching restaurants...',
  get_menu: 'Checking restaurant menu...',
  add_to_cart: 'Updating your cart...',
  view_cart: 'Checking your cart...',
  preview_order: 'Preparing order preview...',
  place_order: 'Placing your order...',
  track_order: 'Checking order status...',
  cancel_order: 'Cancelling order...',
};

function sanitizeJsonSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const copy = { ...schema };
  delete copy.$schema;
  return copy;
}

/**
 * Connects a persistent per-conversation MCP client to the existing /mcp
 * Streamable HTTP endpoint (or InMemoryTransport fallback when no HTTP port exists).
 */
export async function ensureMcpBridge({ conversation, user, rawToken, serverPort }) {
  const tokenHash = user.tokenHash;

  if (
    conversation.mcpBridge &&
    conversation.mcpBridge.tokenHash === tokenHash &&
    conversation.mcpBridge.connected
  ) {
    return conversation.mcpBridge;
  }

  if (conversation.mcpBridge) {
    await conversation.mcpBridge.close();
    conversation.mcpBridge = null;
  }

  const client = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });
  let transport;
  let localServer = null;
  let serverConversationId = null;

  if (serverPort && rawToken) {
    const mcpUrl = new URL(`http://127.0.0.1:${serverPort}/mcp`);
    transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${rawToken}`,
        },
      },
    });
    await client.connect(transport);
    serverConversationId = `mcp_${transport.sessionId}`;
  } else {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    serverConversationId = `conv_${conversation.id}`;
    localServer = createTwiggyMcpServer(() => ({
      user,
      conversationId: serverConversationId,
    }));
    await localServer.connect(serverTransport);
    transport = clientTransport;
    await client.connect(transport);
  }

  const listed = await client.listTools();
  const functionDeclarations = listed.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parametersJsonSchema: sanitizeJsonSchema(tool.inputSchema),
  }));

  const bridge = {
    client,
    transport,
    tokenHash,
    connected: true,
    sessionId: transport.sessionId || null,
    conversationId: serverConversationId,
    functionDeclarations,
    async callTool(name, args) {
      const res = await client.callTool({ name, arguments: args || {} });
      const text = res?.content?.[0]?.text || '{}';
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { rawText: text };
      }
      return {
        isError: Boolean(res?.isError),
        payload: parsed,
      };
    },
    async close() {
      bridge.connected = false;
      try {
        await transport.close();
      } catch {
        // ignore
      }
      try {
        await client.close();
      } catch {
        // ignore
      }
      if (localServer) {
        try {
          await localServer.close();
        } catch {
          // ignore
        }
      }
    },
  };

  conversation.mcpBridge = bridge;
  return bridge;
}
