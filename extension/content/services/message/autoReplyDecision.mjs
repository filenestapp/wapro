/**
 * @typedef {'timeBased' | 'autoReply'} AutoReplyFallbackSource
 * @typedef {{ source: AutoReplyFallbackSource, message: string }} AutoReplyFallback
 * @typedef {{
 *   aiAssistantEnabled?: boolean,
 *   globalAutoReplyEnabled?: boolean,
 *   canProcessChat?: boolean,
 *   fallbackSource?: AutoReplyFallbackSource | null,
 *   fallbackMessage?: string,
 * }} AutoReplyDecisionInput
 * @typedef {{
 *   shouldUseAIAssistant: boolean,
 *   reason: string,
 *   fallback: AutoReplyFallback | null,
 * }} AutoReplyDecision
 */

/**
 * An ID as text and without the device: WhatsApp gives mentions as objects, not as texts.
 * @param {any} id
 * @returns {string}
 */
function plainId(id) {
  const text = typeof id === 'string' ? id : id?._serialized || (id?.user && id?.server ? `${id.user}@${id.server}` : '');
  return text.replace(/:\d+@/, '@');
}

/** @param {any} incomingMessage @param {string} chatId */
export function isGroupMessage(incomingMessage, chatId) {
  return !!incomingMessage?.isGroupMsg || !!chatId?.endsWith('@g.us');
}

/**
 * In a group only a message that mentions the user gets an answer.
 * @param {any} incomingMessage
 * @param {string} chatId
 * @param {string[]} myIds The user's own IDs: the one with the phone number and the one that groups use without it.
 */
export function canAutoReplyToIncomingMessage(incomingMessage, chatId, myIds) {
  if (!chatId) {
    return false;
  }

  if (isGroupMessage(incomingMessage, chatId)) {
    const mine = new Set(myIds.map(plainId).filter(Boolean));
    return (incomingMessage?.mentionedJidList || []).some(id => mine.has(plainId(id)));
  }

  return true;
}

export function normalizeChatId(chatId) {
  if (!chatId || typeof chatId !== 'string') {
    return '';
  }

  try {
    return decodeURIComponent(chatId).trim();
  } catch (_error) {
    return chatId.trim();
  }
}

export function isSameChatId(leftChatId, rightChatId) {
  const left = normalizeChatId(leftChatId);
  const right = normalizeChatId(rightChatId);
  return !!left && !!right && left === right;
}

/**
 * @param {AutoReplyDecisionInput} input
 * @returns {AutoReplyDecision}
 */
export function resolveAutoReplyDecision({
  aiAssistantEnabled = false,
  globalAutoReplyEnabled = false,
  canProcessChat = false,
  fallbackSource = null,
  fallbackMessage = '',
} = {}) {
  if (!canProcessChat) {
    return {
      shouldUseAIAssistant: false,
      reason: 'chat-not-eligible',
      fallback: null,
    };
  }

  if (aiAssistantEnabled) {
    return {
      shouldUseAIAssistant: true,
      reason: 'contact-ai-assistant',
      fallback: globalAutoReplyEnabled && fallbackMessage
        ? {
          source: fallbackSource || 'autoReply',
          message: fallbackMessage,
        }
        : null,
    };
  }

  if (globalAutoReplyEnabled) {
    return {
      shouldUseAIAssistant: true,
      reason: 'global-auto-reply',
      fallback: fallbackMessage
        ? {
          source: fallbackSource || 'autoReply',
          message: fallbackMessage,
        }
        : null,
    };
  }

  return {
    shouldUseAIAssistant: false,
    reason: 'disabled',
    fallback: null,
  };
}
