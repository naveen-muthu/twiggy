import { apiRequest, streamSseRequest } from './apiClient';

export function sendAgentChat({ message, conversationId }) {
  return apiRequest('/api/agent/chat', {
    method: 'POST',
    body: {
      message,
      ...(conversationId ? { conversation_id: conversationId } : {}),
    },
  });
}

export function streamAgentChat({ message, conversationId, signal, onEvent }) {
  return streamSseRequest('/api/agent/chat/stream', {
    body: {
      message,
      ...(conversationId ? { conversation_id: conversationId } : {}),
    },
    signal,
    onEvent,
  });
}

export function getAgentConversation(conversationId) {
  return apiRequest(`/api/agent/conversations/${encodeURIComponent(conversationId)}`);
}

export function deleteAgentConversation(conversationId) {
  return apiRequest(`/api/agent/conversations/${encodeURIComponent(conversationId)}`, {
    method: 'DELETE',
  });
}
