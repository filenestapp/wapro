export function elementHasClassToken(element, token) {
  const className = element?.className;
  if (typeof className === 'string') {
    return className.includes(token);
  }
  if (className?.baseVal && typeof className.baseVal === 'string') {
    return className.baseVal.includes(token);
  }
  return false;
}

export function isWAPlusMessageFunctionElement(element) {
  return Boolean(
    element?.classList?.contains?.('wa-plus-message-functions')
    || element?.closest?.('.wa-plus-message-functions')
  );
}

export function findMessageLikeAncestor(element) {
  if (!element || isWAPlusMessageFunctionElement(element)) {
    return null;
  }

  if (element.getAttribute?.('data-id') || element.getAttribute?.('data-message-id')) {
    return element;
  }

  return element.closest?.('[data-id], [data-message-id]') || null;
}

export function isMessageLikeElement(element) {
  if (!element) {
    return false;
  }

  if (isWAPlusMessageFunctionElement(element)) {
    return false;
  }

  if (element.getAttribute?.('data-id') || element.getAttribute?.('data-message-id')) {
    return true;
  }

  if (elementHasClassToken(element, 'message-in') || elementHasClassToken(element, 'message-out')) {
    return true;
  }

  return Boolean(
    element.querySelector?.('[data-id], [data-message-id], [class*="message-in"], [class*="message-out"]')
  );
}
