import { Router } from 'express';
import { requireAuth } from '../commerce/middleware/auth.js';
import { AppError } from '../utils/errors.js';
import { runAgentChat } from './agentService.js';
import {
  deleteConversationForUser,
  getConversationForUser,
} from './conversationStore.js';

const router = Router();

router.use(requireAuth);

function extractRawBearer(req) {
  const header = req.headers.authorization || '';
  const parts = header.trim().split(/\s+/);
  return parts.length === 2 ? parts[1] : null;
}

function getServerPort(req) {
  const addr = req.socket?.server?.address?.();
  return addr && typeof addr === 'object' ? addr.port : null;
}

router.post('/chat', async (req, res) => {
  const { message, conversation_id } = req.body || {};
  const result = await runAgentChat({
    user: req.user,
    rawToken: extractRawBearer(req),
    message,
    conversationId: conversation_id ?? null,
    serverPort: getServerPort(req),
  });
  res.status(200).json(result);
});

router.post('/chat/stream', async (req, res, next) => {
  const { message, conversation_id } = req.body || {};
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({
      error: {
        code: 'EMPTY_MESSAGE',
        message: 'message must be a non-empty string.',
      },
    });
  }

  // Validate conversation ownership before starting SSE headers
  if (conversation_id) {
    try {
      getConversationForUser(req.user.id, conversation_id);
    } catch (err) {
      return next(err);
    }
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const writeSse = (eventName, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await runAgentChat({
      user: req.user,
      rawToken: extractRawBearer(req),
      message,
      conversationId: conversation_id ?? null,
      serverPort: getServerPort(req),
      onEvent: writeSse,
    });
  } catch (err) {
    const errorPayload =
      err instanceof AppError
        ? { code: err.code, message: err.message }
        : { code: 'AI_SERVICE_UNAVAILABLE', message: 'Unable to complete AI request.' };
    writeSse('error', { error: errorPayload });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

router.get('/conversations/:id', async (req, res) => {
  const conv = getConversationForUser(req.user.id, req.params.id);
  res.status(200).json({
    conversation_id: conv.id,
    history: conv.history,
    context: conv.workingContext,
    created_at: conv.createdAt,
    updated_at: conv.updatedAt,
  });
});

router.delete('/conversations/:id', async (req, res) => {
  const result = await deleteConversationForUser(req.user.id, req.params.id);
  res.status(200).json(result);
});

export default router;
