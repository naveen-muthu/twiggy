import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { deleteAgentConversation, streamAgentChat } from '../services/agentService';
import { useAuth } from './AuthContext';
import { useCart } from './CartContext';

const ChatContext = createContext(null);

export function ChatProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const { refreshCart } = useCart();

  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeToolLabel, setActiveToolLabel] = useState('');
  const [confirmationState, setConfirmationState] = useState(null);
  const [lastOrder, setLastOrder] = useState(null);
  const [error, setError] = useState('');

  const abortRef = useRef(null);
  const isStreamingRef = useRef(false);

  const abortOngoingStream = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    isStreamingRef.current = false;
    setIsStreaming(false);
    setActiveToolLabel('');
  }, []);

  // Reset conversation state cleanly whenever auth user changes or logs out
  useEffect(() => {
    abortOngoingStream();
    setConversationId(null);
    setMessages([]);
    setConfirmationState(null);
    setLastOrder(null);
    setError('');
  }, [isAuthenticated, user?.id, abortOngoingStream]);

  // Clean up active SSE connection on unmount
  useEffect(() => {
    return () => {
      abortOngoingStream();
    };
  }, [abortOngoingStream]);

  const startNewChat = useCallback(async () => {
    abortOngoingStream();
    const prevId = conversationId;
    setConversationId(null);
    setMessages([]);
    setConfirmationState(null);
    setLastOrder(null);
    setError('');
    if (prevId) {
      try {
        await deleteAgentConversation(prevId);
      } catch {
        // Ignore if conversation already expired on server
      }
    }
  }, [abortOngoingStream, conversationId]);

  const sendMessage = useCallback(
    async (rawText) => {
      const text = typeof rawText === 'string' ? rawText.trim() : '';
      if (!text || isStreamingRef.current) return null;

      setError('');
      isStreamingRef.current = true;
      setIsStreaming(true);
      setActiveToolLabel('Thinking...');

      const userMsgId = `u_${Date.now()}`;
      const assistantMsgId = `a_${Date.now()}`;

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', text },
        { id: assistantMsgId, role: 'assistant', text: '', tools: [], visuals: [], pending: true },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;

      let shouldRefreshCart = false;
      let finalPayload = null;

      try {
        await streamAgentChat({
          message: text,
          conversationId,
          signal: controller.signal,
          onEvent: (eventName, payload) => {
            if (eventName === 'session' && payload?.conversation_id) {
              setConversationId(payload.conversation_id);
            } else if (eventName === 'confirmation_state') {
              setConfirmationState(payload);
            } else if (eventName === 'tool_start') {
              setActiveToolLabel(payload?.label || `Running ${payload?.tool}...`);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        tools: [
                          ...m.tools,
                          {
                            tool: payload.tool,
                            label: payload.label,
                            status: 'running',
                          },
                        ],
                      }
                    : m
                )
              );
            } else if (eventName === 'tool_result' || eventName === 'tool_error') {
              const ok = eventName === 'tool_result';
              if (ok && ['add_to_cart', 'view_cart', 'place_order'].includes(payload?.tool)) {
                shouldRefreshCart = true;
              }
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantMsgId) return m;
                  const nextTools = [...m.tools];
                  const idx = [...nextTools]
                    .reverse()
                    .findIndex((t) => t.tool === payload?.tool && t.status === 'running');
                  if (idx !== -1) {
                    const realIdx = nextTools.length - 1 - idx;
                    nextTools[realIdx] = {
                      ...nextTools[realIdx],
                      status: ok ? 'done' : 'error',
                      summary: ok ? payload.summary : payload?.error?.message || payload.summary,
                    };
                  } else {
                    nextTools.push({
                      tool: payload?.tool,
                      label: payload?.label,
                      status: ok ? 'done' : 'error',
                      summary: ok ? payload?.summary : payload?.error?.message,
                    });
                  }
                  const nextVisuals =
                    ok && payload?.visual ? [...(m.visuals || []), payload.visual] : m.visuals || [];
                  return { ...m, tools: nextTools, visuals: nextVisuals };
                })
              );
            } else if (eventName === 'text_delta' && typeof payload?.delta === 'string') {
              setActiveToolLabel('');
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, text: m.text + payload.delta } : m
                )
              );
            } else if (eventName === 'done') {
              finalPayload = payload;
              if (payload?.conversation_id) {
                setConversationId(payload.conversation_id);
              }
              if (payload?.confirmation !== undefined) {
                setConfirmationState(payload.confirmation);
              }
              if (payload?.context?.active_order) {
                setLastOrder(payload.context.active_order);
              }
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        text: m.text || payload?.reply || '',
                        pending: false,
                      }
                    : m
                )
              );
            } else if (eventName === 'error') {
              const msg = payload?.error?.message || 'Unable to reach AI Genie.';
              setError(msg);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        text: m.text || msg,
                        pending: false,
                        isError: true,
                      }
                    : m
                )
              );
            }
          },
        });

        if (shouldRefreshCart) {
          await refreshCart();
        }
        return finalPayload;
      } catch (err) {
        if (err?.name === 'AbortError') {
          return null;
        }
        const msg = err?.message || 'Failed to communicate with AI Genie.';
        setError(msg);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, text: m.text || msg, pending: false, isError: true } : m
          )
        );
        return null;
      } finally {
        abortRef.current = null;
        isStreamingRef.current = false;
        setIsStreaming(false);
        setActiveToolLabel('');
      }
    },
    [conversationId, refreshCart]
  );

  return (
    <ChatContext.Provider
      value={{
        conversationId,
        messages,
        isStreaming,
        activeToolLabel,
        confirmationState,
        lastOrder,
        error,
        sendMessage,
        startNewChat,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside ChatProvider');
  return ctx;
}
