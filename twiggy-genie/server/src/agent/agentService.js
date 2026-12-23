import { fetchUserProfile } from '../commerce/services/profileService.js';
import { config } from '../config/env.js';
import { processAuthenticConfirmationTurn } from '../safety/confirmationGate.js';
import { AppError, ValidationError } from '../utils/errors.js';
import {
  appendConversationHistory,
  getOrCreateConversation,
  withConversationLock,
} from './conversationStore.js';
import { createGeminiClient } from './geminiClient.js';
import { ensureMcpBridge, TOOL_ACTIVITY_LABELS } from './mcpClientBridge.js';
import { buildAgentSystemPrompt } from './systemPrompt.js';

function summarizeToolPayload(toolName, isError, payload) {
  if (isError) {
    return payload?.error?.message || 'Tool execution failed.';
  }
  switch (toolName) {
    case 'search_restaurants':
      return `Found ${payload?.count ?? 0} restaurant(s) in ${payload?.city || 'selected city'}.`;
    case 'get_menu':
      return `Loaded ${payload?.count ?? 0} dishes from ${payload?.restaurant?.name || 'restaurant'}.`;
    case 'add_to_cart':
      return `Cart now has ${payload?.summary?.item_count ?? 0} item(s).`;
    case 'view_cart':
      return payload?.items?.length
        ? `Cart total ₹${payload?.summary?.total_amount ?? 0} (${payload.items.length} line item(s)).`
        : 'Cart is currently empty.';
    case 'preview_order':
      return `Created pending preview ${payload?.confirmation_id} (total ₹${payload?.total_amount}).`;
    case 'place_order':
      return `Placed order ${payload?.order?.order_code} (status: ${payload?.order?.status}).`;
    case 'track_order':
      return `Order ${payload?.order?.order_code} is ${payload?.order?.status}.`;
    case 'cancel_order':
      return `Order ${payload?.order?.order_code} is ${payload?.order?.status}.`;
    default:
      return 'Completed.';
  }
}

function buildVisualPayload(toolName, isError, payload) {
  if (isError || !payload) return null;

  if (toolName === 'search_restaurants' && Array.isArray(payload.restaurants)) {
    const restaurants = payload.restaurants.slice(0, 6).map((r) => ({
      id: r.restaurant_id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      price_band: r.price_band,
      open_hours: r.open_hours,
      is_open_now: r.is_open_now,
      estimated_min_eta_minutes: r.estimated_min_eta_minutes,
    }));

    const dishes = [];
    for (const r of payload.restaurants) {
      if (!Array.isArray(r.matching_dishes)) continue;
      for (const d of r.matching_dishes) {
        dishes.push({
          ...d,
          dish_id: d.dish_id || d.id,
          restaurant_id: r.restaurant_id,
          restaurant_name: r.name,
          restaurant_open_now: r.is_open_now,
        });
        if (dishes.length >= 12) break;
      }
      if (dishes.length >= 12) break;
    }

    return {
      kind: 'search_results',
      city: payload.city,
      restaurants,
      dishes,
    };
  }

  if (toolName === 'get_menu' && Array.isArray(payload.dishes)) {
    return {
      kind: 'menu',
      restaurant: payload.restaurant
        ? {
            id: payload.restaurant.restaurant_id,
            name: payload.restaurant.name,
            city: payload.restaurant.city,
            cuisine: payload.restaurant.cuisine,
            rating: payload.restaurant.rating,
            is_open_now: payload.restaurant.is_open_now,
            open_hours: payload.restaurant.open_hours,
          }
        : null,
      dishes: payload.dishes.slice(0, 12).map((d) => ({
        ...d,
        id: d.dish_id,
        veg_type: d.vegetarian_status,
        restaurant_id: payload.restaurant?.restaurant_id,
        restaurant_name: payload.restaurant?.name,
        restaurant_open_now: payload.restaurant?.is_open_now,
      })),
    };
  }

  if (toolName === 'add_to_cart' || toolName === 'view_cart') {
    return {
      kind: 'cart',
      restaurant: payload.restaurant || null,
      items: payload.items || [],
      summary: payload.summary || null,
      health_warnings: payload.health_warnings || [],
    };
  }

  if (toolName === 'preview_order') {
    return {
      kind: 'preview',
      confirmation_id: payload.confirmation_id,
      status: payload.status,
      total_amount: payload.total_amount,
      requires_high_value_confirm: payload.requires_high_value_confirm,
      high_value_confirmed: payload.high_value_confirmed,
      restaurant: payload.restaurant || null,
      items: payload.items || [],
    };
  }

  if ((toolName === 'place_order' || toolName === 'track_order' || toolName === 'cancel_order') && payload.order) {
    return {
      kind: 'order',
      order: {
        order_code: payload.order.order_code,
        status: payload.order.status,
        restaurant: payload.order.restaurant,
        charges: payload.order.charges,
        eta: payload.order.eta,
      },
    };
  }

  return null;
}

function updateWorkingContext(workingContext, toolName, payload, isError) {
  if (isError || !payload) return;

  if (toolName === 'search_restaurants' && Array.isArray(payload.restaurants)) {
    workingContext.lastSearchResults = payload.restaurants.slice(0, 10).map((r) => ({
      restaurant_id: r.restaurant_id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      is_open_now: r.is_open_now,
    }));
  } else if (toolName === 'get_menu') {
    if (payload.restaurant) {
      workingContext.selectedRestaurant = {
        id: payload.restaurant.restaurant_id,
        name: payload.restaurant.name,
        city: payload.restaurant.city,
        cuisine: payload.restaurant.cuisine,
      };
    }
    if (Array.isArray(payload.dishes)) {
      workingContext.lastMenuDishes = payload.dishes
        .filter((d) => !d.safety || d.safety.safe)
        .slice(0, 25)
        .map((d) => ({
          dish_id: d.dish_id,
          name: d.name,
          price: d.price,
          vegetarian_status: d.vegetarian_status,
          spice_level: d.spice_level,
        }));
    }
  } else if (toolName === 'add_to_cart' || toolName === 'view_cart') {
    workingContext.activeCart = payload.summary || null;
    if (payload.restaurant) {
      workingContext.selectedRestaurant = payload.restaurant;
    }
    if (toolName === 'add_to_cart') {
      workingContext.pendingConfirmation = null;
    }
  } else if (toolName === 'preview_order') {
    workingContext.pendingConfirmation = {
      confirmation_id: payload.confirmation_id,
      status: payload.status,
      total_amount: payload.total_amount,
      requires_high_value_confirm: payload.requires_high_value_confirm,
      high_value_confirmed: payload.high_value_confirmed,
      expires_at: payload.expires_at,
    };
  } else if (toolName === 'place_order' && payload.order) {
    workingContext.pendingConfirmation = null;
    workingContext.activeCart = null;
    workingContext.activeOrder = {
      id: payload.order.id,
      order_code: payload.order.order_code,
      status: payload.order.status,
    };
  } else if ((toolName === 'track_order' || toolName === 'cancel_order') && payload.order) {
    workingContext.activeOrder = {
      id: payload.order.id,
      order_code: payload.order.order_code,
      status: payload.order.status,
    };
  }
}

function buildGeminiContents(history, currentMessage) {
  const contents = [];
  for (const entry of history) {
    if (entry.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: entry.text }] });
    } else if (entry.role === 'model') {
      const traceNote =
        entry.toolTrace && entry.toolTrace.length > 0
          ? `[Tools used: ${entry.toolTrace.map((t) => `${t.tool} -> ${t.summary}`).join('; ')}]\n`
          : '';
      contents.push({ role: 'model', parts: [{ text: `${traceNote}${entry.text}` }] });
    }
  }
  contents.push({ role: 'user', parts: [{ text: currentMessage }] });
  return contents;
}

/**
 * Executes a single conversational turn for an authenticated user,
 * coordinating authentic confirmation checks, Gemini tool calling, and MCP tools.
 */
export async function runAgentChat({
  user,
  rawToken,
  message,
  conversationId = null,
  serverPort = null,
  geminiClient = null,
  onEvent = null,
}) {
  if (typeof message !== 'string' || !message.trim()) {
    throw new ValidationError('message must be a non-empty string.', 'EMPTY_MESSAGE');
  }
  const userMessage = message.trim();

  const conversation = getOrCreateConversation(user.id, conversationId);

  return withConversationLock(conversation, async () => {
    if (onEvent) {
      onEvent('session', { conversation_id: conversation.id });
    }

    const bridge = await ensureMcpBridge({
      conversation,
      user,
      rawToken,
      serverPort,
    });

    // Deterministic pre-turn check on the authentic HTTP user message
    const confirmationGate = await processAuthenticConfirmationTurn({
      userId: user.id,
      conversationId: bridge.conversationId,
      userMessage,
    });

    if (confirmationGate.action === 'INVALIDATED_BY_TOPIC_CHANGE' || confirmationGate.action === 'CANCELLED_BY_USER' || confirmationGate.action === 'EXPIRED') {
      conversation.workingContext.pendingConfirmation = null;
    } else if (confirmationGate.action === 'APPROVED' && conversation.workingContext.pendingConfirmation) {
      conversation.workingContext.pendingConfirmation.status = 'confirmed';
    } else if (confirmationGate.action === 'HIGH_VALUE_APPROVED' && conversation.workingContext.pendingConfirmation) {
      conversation.workingContext.pendingConfirmation.high_value_confirmed = true;
    }

    if (onEvent && confirmationGate.action !== 'NONE') {
      onEvent('confirmation_state', confirmationGate);
    }

    const { profile } = await fetchUserProfile(user.id);
    const systemInstruction = buildAgentSystemPrompt({
      userProfile: profile,
      workingContext: conversation.workingContext,
      confirmationGate,
    });

    const ai = geminiClient || createGeminiClient();
    const contents = buildGeminiContents(conversation.history, userMessage);
    const toolTrace = [];
    const executedCallIds = new Set();

    let previewedInThisTurn = false;
    let finalReply = '';

    for (let step = 0; step < config.gemini.maxToolIterations; step++) {
      const round = await ai.streamTurn({
        contents,
        systemInstruction,
        functionDeclarations: bridge.functionDeclarations,
        onTextDelta: (delta) => {
          if (onEvent) onEvent('text_delta', { delta });
        },
      });

      if (round.text) {
        finalReply += (finalReply && !finalReply.endsWith('\n') ? '\n\n' : '') + round.text;
      }

      if (!round.functionCalls || round.functionCalls.length === 0) {
        break;
      }

      contents.push(round.modelContent);
      const functionResponseParts = [];

      for (const call of round.functionCalls) {
        const callKey = call.id || `${step}:${call.name}:${JSON.stringify(call.args || {})}`;
        if (executedCallIds.has(callKey)) {
          continue;
        }
        executedCallIds.add(callKey);

        const label = TOOL_ACTIVITY_LABELS[call.name] || `Running ${call.name}...`;
        if (onEvent) {
          onEvent('tool_start', {
            tool: call.name,
            label,
            arguments: call.args || {},
          });
        }

        let toolOutcome;
        // Defense-in-depth: never permit place_order in the same turn as preview_order
        if (call.name === 'place_order' && previewedInThisTurn) {
          toolOutcome = {
            isError: true,
            payload: {
              error: {
                code: 'CONFIRMATION_NOT_APPROVED',
                message:
                  'Cannot place an order in the same turn as preview_order. Present the preview and wait for explicit user approval.',
              },
            },
          };
        } else {
          try {
            toolOutcome = await bridge.callTool(call.name, call.args || {});
          } catch (err) {
            toolOutcome = {
              isError: true,
              payload: {
                error: {
                  code: err instanceof AppError ? err.code : 'MCP_TOOL_ERROR',
                  message: err?.message || 'Tool execution failed.',
                },
              },
            };
          }
        }

        if (call.name === 'preview_order' && !toolOutcome.isError) {
          previewedInThisTurn = true;
        }

        updateWorkingContext(
          conversation.workingContext,
          call.name,
          toolOutcome.payload,
          toolOutcome.isError
        );

        const summary = summarizeToolPayload(call.name, toolOutcome.isError, toolOutcome.payload);
        const visual = buildVisualPayload(call.name, toolOutcome.isError, toolOutcome.payload);
        const traceEntry = {
          tool: call.name,
          label,
          arguments: call.args || {},
          success: !toolOutcome.isError,
          summary,
          ...(visual ? { visual } : {}),
          ...(toolOutcome.isError ? { error: toolOutcome.payload?.error } : {}),
        };
        toolTrace.push(traceEntry);

        if (onEvent) {
          onEvent(toolOutcome.isError ? 'tool_error' : 'tool_result', traceEntry);
        }

        functionResponseParts.push({
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response: { output: toolOutcome.payload },
          },
        });
      }

      contents.push({ role: 'user', parts: functionResponseParts });
    }

    if (!finalReply.trim()) {
      finalReply =
        'I have processed your request. Please let me know how you would like to proceed.';
      if (onEvent) onEvent('text_delta', { delta: finalReply });
    }

    appendConversationHistory(conversation, userMessage, finalReply.trim(), toolTrace);

    const responsePayload = {
      conversation_id: conversation.id,
      model: ai.model,
      reply: finalReply.trim(),
      tool_trace: toolTrace,
      confirmation: conversation.workingContext.pendingConfirmation,
      context: {
        selected_restaurant: conversation.workingContext.selectedRestaurant,
        active_cart: conversation.workingContext.activeCart,
        active_order: conversation.workingContext.activeOrder,
      },
    };

    if (onEvent) {
      onEvent('done', responsePayload);
    }

    return responsePayload;
  });
}
