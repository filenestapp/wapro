/**
 * @typedef {'timeBased' | 'autoReply'} AutoReplyFallbackSource
 * @typedef {{ source: AutoReplyFallbackSource, message: string }} AutoReplyFallback
 * @typedef {{
 *   workflowExecuted?: boolean,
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

export function canAutoReplyToIncomingMessage(incomingMessage, chatId, currentUserId) {
  if (!chatId) {
    return false;
  }

  if (incomingMessage?.isGroupMsg) {
    const mentionedJidList = incomingMessage?.mentionedJidList || [];
    return !!currentUserId && mentionedJidList.includes(currentUserId);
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
  workflowExecuted = false,
  aiAssistantEnabled = false,
  globalAutoReplyEnabled = false,
  canProcessChat = false,
  fallbackSource = null,
  fallbackMessage = '',
} = {}) {
  if (workflowExecuted) {
    return {
      shouldUseAIAssistant: false,
      reason: 'workflow-executed',
      fallback: null,
    };
  }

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
