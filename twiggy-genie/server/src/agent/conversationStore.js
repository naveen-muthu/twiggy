import crypto from 'node:crypto';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';

const conversations = new Map();
const MAX_HISTORY_MESSAGES = 24;

/**
 * Retrieves an existing user-owned conversation or creates a new one.
 * Prevents cross-user access if a caller passes another user's conversationId.
 */
export function getOrCreateConversation(userId, requestedConversationId = null) {
  if (requestedConversationId) {
    const existing = conversations.get(requestedConversationId);
    if (!existing) {
      throw new NotFoundError('Conversation not found.', 'CONVERSATION_NOT_FOUND');
    }
    if (Number(existing.userId) !== Number(userId)) {
      throw new ForbiddenError(
        'You do not have permission to access another user conversation.',
        'CONVERSATION_ACCESS_DENIED'
      );
    }
    return existing;
  }

  const id = crypto.randomUUID();
  const record = {
    id,
    userId,
    history: [],
    workingContext: {
      selectedRestaurant: null,
      lastSearchResults: [],
      lastMenuDishes: [],
      activeCart: null,
      activeOrder: null,
      pendingConfirmation: null,
    },
    mcpBridge: null,
    lockPromise: Promise.resolve(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  conversations.set(id, record);
  return record;
}

/**
 * Fetches an existing user-owned conversation without creating a new one.
 */
export function getConversationForUser(userId, conversationId) {
  const existing = conversations.get(conversationId);
  if (!existing) {
    throw new NotFoundError('Conversation not found.', 'CONVERSATION_NOT_FOUND');
  }
  if (Number(existing.userId) !== Number(userId)) {
    throw new ForbiddenError(
      'You do not have permission to access another user conversation.',
      'CONVERSATION_ACCESS_DENIED'
    );
  }
  return existing;
}

/**
 * Serializes turns within the same conversation to prevent race conditions
 * or duplicate tool execution.
 */
export async function withConversationLock(conversation, fn) {
  const previous = conversation.lockPromise;
  let release;
  conversation.lockPromise = new Promise((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    return await fn();
  } finally {
    conversation.updatedAt = new Date().toISOString();
    release();
  }
}

/**
 * Appends a turn summary to bounded conversation history.
 */
export function appendConversationHistory(conversation, userText, assistantText, toolTrace = []) {
  conversation.history.push({
    role: 'user',
    text: userText,
    timestamp: new Date().toISOString(),
  });
  conversation.history.push({
    role: 'model',
    text: assistantText,
    toolTrace: toolTrace.map((t) => ({
      tool: t.tool,
      success: t.success,
      summary: t.summary,
    })),
    timestamp: new Date().toISOString(),
  });

  if (conversation.history.length > MAX_HISTORY_MESSAGES) {
    conversation.history.splice(0, conversation.history.length - MAX_HISTORY_MESSAGES);
  }
}

/**
 * Closes and deletes a specific user-owned conversation.
 */
export async function deleteConversationForUser(userId, conversationId) {
  const conv = getConversationForUser(userId, conversationId);
  if (conv.mcpBridge) {
    await conv.mcpBridge.close();
    conv.mcpBridge = null;
  }
  conversations.delete(conversationId);
  return { deleted: true, conversation_id: conversationId };
}

/**
 * Closes all active MCP client bridges across all conversations on shutdown.
 */
export async function closeAllAgentConversations() {
  const list = [...conversations.values()];
  conversations.clear();
  for (const conv of list) {
    if (conv.mcpBridge) {
      try {
        await conv.mcpBridge.close();
      } catch {
        // ignore close error on shutdown
      }
      conv.mcpBridge = null;
    }
  }
}
