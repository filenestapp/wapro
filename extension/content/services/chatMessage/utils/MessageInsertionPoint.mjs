import { elementHasClassToken } from './MessageMutationDetection.mjs';

function hasMessageId(element) {
  return Boolean(element?.getAttribute?.('data-id') || element?.getAttribute?.('data-message-id'));
}

function findMessageIdElement(element) {
  if (hasMessageId(element)) {
    return element;
  }
  return element?.querySelector?.('[data-id], [data-message-id]') || null;
}

function findOwnedMessageContainerElement(messageElement) {
  const bubble = '[data-testid="msg-container"]';
  if (messageElement.matches?.(bubble)) return messageElement;
  const containers = Array.from(messageElement.querySelectorAll(bubble));
  const ownedContainer = containers.find((container) => {
    const owner = container?.closest?.('[data-id], [data-message-id]');
    return !owner || owner === messageElement;
  });
  if (ownedContainer) {
    return ownedContainer;
  }

  // A WhatsApp message row can exist before its bubble has finished rendering.
  // Injecting into that row makes the toolbar span the full conversation width.
  // Defer until the owned msg-container is available instead.
  return null;
}

export function findMessageFunctionInsertionPoint(messageContainer) {
  if (!messageContainer) {
    return null;
  }

  const messageIdElement = findMessageIdElement(messageContainer);
  if (messageIdElement) {
    return findOwnedMessageContainerElement(messageIdElement);
  }

  const contentSelectors = [
    '[class*="message-in"]',
    '[class*="message-out"]',
  ];

  for (const selector of contentSelectors) {
    const element = messageContainer.querySelector?.(selector);
    if (element) {
      return element;
    }
  }

  if (elementHasClassToken(messageContainer, 'message-in') || elementHasClassToken(messageContainer, 'message-out')) {
    return messageContainer;
  }

  return null;
}
