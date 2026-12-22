import { withTransaction } from '../db/pool.js';
import { ValidationError } from '../utils/errors.js';

const APPROVE_PATTERNS = [
  /^(yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|approve|approved|proceed|go ahead|place it|place order|place the order|do it|yes please|confirm order)[.!\s]*$/i,
  /^(yes|yep|yeah|ok|okay|sure)[,!\s]+((please|i)\s+)?(confirm|approve|place|proceed|go ahead|order)/i,
  /^i\s+(confirm|approve)(\s+(this|it|that|the))?(\s+(order|total|amount|purchase))?(\s+(over|above)\s*2000)?[.!\s]*$/i,
  /^confirm\s+(the\s+)?(order|total|over\s*2000|above\s*2000)/i,
];

const REJECT_PATTERNS = [
  /^(no|nope|nah|cancel|stop|never mind|nevermind|don't|do not|abort|reject)[.!\s]*$/i,
  /^(no|nope|nah)[,!\s]+(cancel|stop|abort|reject|never mind|nevermind|don't|do not)(\s+(that|it|this|the order|order))?[.!\s]*$/i,
  /^(no|cancel|don't|do not)\s+(place|confirm|order|proceed|that|it|this)(\s+(that|it|this|the order|order))?[.!\s]*$/i,
];

/**
 * Deterministically classifies an authentic HTTP user message while a
 * confirmation is pending. Only genuine user messages enter this classifier;
 * LLM text, tool outputs, and restaurant descriptions are never accepted.
 */
export function classifyAuthenticUserReply(rawMessage) {
  if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
    return 'OTHER_OR_TOPIC_CHANGE';
  }
  const text = rawMessage.trim();
  if (REJECT_PATTERNS.some((re) => re.test(text))) {
    return 'REJECT';
  }
  if (APPROVE_PATTERNS.some((re) => re.test(text))) {
    return 'APPROVE';
  }
  return 'OTHER_OR_TOPIC_CHANGE';
}

/**
 * Processes an authentic user reply in a server-owned (userId, conversationId)
 * context before any AI turn runs.
 * - Rejects/cancels if the user says no.
 * - Invalidates pending confirmations if the user changes topic or sends an
 *   unrelated message so a later unrelated "yes" can never approve an old order.
 * - Promotes only the single active confirmation bound to (userId, conversationId).
 * - Requires a separate second authentic message when total_amount > 2000.
 */
export async function processAuthenticConfirmationTurn({ userId, conversationId, userMessage }) {
  if (!userId || !conversationId) {
    throw new ValidationError(
      'Authenticated userId and server-owned conversationId are required.',
      'INVALID_CONVERSATION_CONTEXT'
    );
  }

  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT *
       FROM order_confirmations
       WHERE user_id = ?
         AND conversation_id = ?
         AND status IN ('pending', 'confirmed')
         AND consumed_at IS NULL
       ORDER BY created_at DESC
       FOR UPDATE`,
      [userId, conversationId]
    );

    if (rows.length === 0) {
      return { hasActiveConfirmation: false, action: 'NONE' };
    }

    // Defense-in-depth: if >1 active unconsumed rows ever existed, cancel all to prevent ambiguity
    if (rows.length > 1) {
      await conn.execute(
        `UPDATE order_confirmations
         SET status = 'cancelled'
         WHERE user_id = ?
           AND conversation_id = ?
           AND status IN ('pending', 'confirmed')
           AND consumed_at IS NULL`,
        [userId, conversationId]
      );
      return {
        hasActiveConfirmation: false,
        action: 'INVALIDATED_AMBIGUOUS_PREVIEWS',
      };
    }

    const conf = rows[0];
    const now = new Date();
    if (new Date(conf.expires_at) <= now) {
      await conn.execute(
        `UPDATE order_confirmations SET status = 'expired' WHERE id = ?`,
        [conf.id]
      );
      return {
        hasActiveConfirmation: false,
        action: 'EXPIRED',
        confirmationId: conf.id,
      };
    }

    // Already fully approved and waiting for place_order inside this turn (only if <= 2000 or high value already confirmed)
    const alreadyReady =
      conf.status === 'confirmed' &&
      (!conf.requires_high_value_confirm || Boolean(conf.high_value_confirmed));
    if (alreadyReady) {
      return {
        hasActiveConfirmation: true,
        action: 'READY_FOR_ORDER',
        confirmationId: conf.id,
      };
    }

    const intent = classifyAuthenticUserReply(userMessage);

    if (intent === 'REJECT') {
      await conn.execute(
        `UPDATE order_confirmations SET status = 'cancelled' WHERE id = ?`,
        [conf.id]
      );
      return {
        hasActiveConfirmation: false,
        action: 'CANCELLED_BY_USER',
        confirmationId: conf.id,
      };
    }

    if (intent === 'OTHER_OR_TOPIC_CHANGE') {
      // Critical security rule: unrelated messages or topic changes invalidate pending confirmation
      await conn.execute(
        `UPDATE order_confirmations SET status = 'cancelled' WHERE id = ?`,
        [conf.id]
      );
      return {
        hasActiveConfirmation: false,
        action: 'INVALIDATED_BY_TOPIC_CHANGE',
        confirmationId: conf.id,
      };
    }

    // intent === 'APPROVE'
    if (conf.status === 'pending') {
      await conn.execute(
        `UPDATE order_confirmations
         SET status = 'confirmed', confirmed_at = UTC_TIMESTAMP()
         WHERE id = ? AND user_id = ? AND status = 'pending'`,
        [conf.id, userId]
      );

      if (conf.requires_high_value_confirm) {
        return {
          hasActiveConfirmation: true,
          action: 'AWAITING_HIGH_VALUE_SECOND_APPROVAL',
          confirmationId: conf.id,
          totalAmount: Number(conf.total_amount),
        };
      }

      return {
        hasActiveConfirmation: true,
        action: 'APPROVED',
        confirmationId: conf.id,
        totalAmount: Number(conf.total_amount),
      };
    }

    // Second distinct approval for > INR 2,000
    if (conf.status === 'confirmed' && conf.requires_high_value_confirm && !conf.high_value_confirmed) {
      await conn.execute(
        `UPDATE order_confirmations
         SET high_value_confirmed = TRUE, high_value_confirmed_at = UTC_TIMESTAMP()
         WHERE id = ? AND user_id = ? AND status = 'confirmed'`,
        [conf.id, userId]
      );

      return {
        hasActiveConfirmation: true,
        action: 'HIGH_VALUE_APPROVED',
        confirmationId: conf.id,
        totalAmount: Number(conf.total_amount),
      };
    }

    return { hasActiveConfirmation: true, action: 'NONE', confirmationId: conf.id };
  });
}
