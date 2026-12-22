import crypto from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { Router } from 'express';
import { requireAuth } from '../commerce/middleware/auth.js';
import { createTwiggyMcpServer } from './mcpServer.js';

const sessions = new Map();

function buildAuthInfo(user) {
  return {
    token: user.tokenHash,
    clientId: String(user.id),
    scopes: ['mcp'],
    extra: { user },
  };
}

function jsonRpcError(res, httpStatus, code, message) {
  return res.status(httpStatus).json({
    jsonrpc: '2.0',
    error: { code, message },
    id: null,
  });
}

/**
 * Closes all active MCP sessions cleanly on server shutdown or test teardown.
 */
export async function closeAllMcpSessions() {
  const active = [...sessions.values()];
  sessions.clear();
  for (const session of active) {
    try {
      await session.transport.close();
    } catch {
      // Ignore close errors during shutdown
    }
    try {
      await session.server.close();
    } catch {
      // Ignore close errors during shutdown
    }
  }
}

/**
 * Returns the server-owned conversation ID for an active MCP session
 * (used by safety gates & tests without allowing LLM spoofing).
 */
export function getMcpSessionInfo(sessionId) {
  return sessions.get(sessionId) || null;
}

/**
 * Creates the authenticated Express router serving Streamable HTTP MCP at /mcp.
 */
export function createMcpRouter() {
  const router = Router();

  router.use(requireAuth);

  router.post('/', async (req, res) => {
    try {
      req.auth = buildAuthInfo(req.user);
      const sessionIdHeader = req.headers['mcp-session-id'];
      const sessionId = Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader;

      if (sessionId) {
        const existing = sessions.get(sessionId);
        if (!existing) {
          return jsonRpcError(res, 404, -32001, 'MCP session not found.');
        }
        if (Number(existing.userId) !== Number(req.user.id)) {
          return jsonRpcError(res, 403, -32003, 'Session belongs to a different authenticated user.');
        }
        existing.context.user = req.user;
        await existing.transport.handleRequest(req, res, req.body);
        return;
      }

      if (!isInitializeRequest(req.body)) {
        return jsonRpcError(
          res,
          400,
          -32000,
          'Bad Request: Missing mcp-session-id for non-initialize request.'
        );
      }

      const context = {
        user: req.user,
        conversationId: null,
      };
      const mcpServer = createTwiggyMcpServer(() => context);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (newSessionId) => {
          context.conversationId = `mcp_${newSessionId}`;
          sessions.set(newSessionId, {
            server: mcpServer,
            transport,
            userId: req.user.id,
            conversationId: context.conversationId,
            context,
          });
        },
        onsessionclosed: (closedSessionId) => {
          sessions.delete(closedSessionId);
        },
      });

      transport.onclose = () => {
        if (transport.sessionId) {
          sessions.delete(transport.sessionId);
        }
      };

      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[MCPError]', err?.message || err);
      if (!res.headersSent) {
        jsonRpcError(res, 500, -32603, 'Internal MCP server error.');
      }
    }
  });

  router.get('/', async (req, res) => {
    try {
      req.auth = buildAuthInfo(req.user);
      const sessionIdHeader = req.headers['mcp-session-id'];
      const sessionId = Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader;
      if (!sessionId) {
        return jsonRpcError(res, 400, -32000, 'Bad Request: Missing mcp-session-id header.');
      }
      const existing = sessions.get(sessionId);
      if (!existing) {
        return jsonRpcError(res, 404, -32001, 'MCP session not found.');
      }
      if (Number(existing.userId) !== Number(req.user.id)) {
        return jsonRpcError(res, 403, -32003, 'Session belongs to a different authenticated user.');
      }
      existing.context.user = req.user;
      await existing.transport.handleRequest(req, res);
    } catch (err) {
      console.error('[MCPSseError]', err?.message || err);
      if (!res.headersSent) {
        jsonRpcError(res, 500, -32603, 'Internal MCP server error.');
      }
    }
  });

  router.delete('/', async (req, res) => {
    try {
      req.auth = buildAuthInfo(req.user);
      const sessionIdHeader = req.headers['mcp-session-id'];
      const sessionId = Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader;
      if (!sessionId) {
        return jsonRpcError(res, 400, -32000, 'Bad Request: Missing mcp-session-id header.');
      }
      const existing = sessions.get(sessionId);
      if (!existing) {
        return jsonRpcError(res, 404, -32001, 'MCP session not found.');
      }
      if (Number(existing.userId) !== Number(req.user.id)) {
        return jsonRpcError(res, 403, -32003, 'Session belongs to a different authenticated user.');
      }
      await existing.transport.handleRequest(req, res);
      sessions.delete(sessionId);
      await existing.server.close();
    } catch (err) {
      console.error('[MCPDeleteError]', err?.message || err);
      if (!res.headersSent) {
        jsonRpcError(res, 500, -32603, 'Internal MCP server error.');
      }
    }
  });

  return router;
}
