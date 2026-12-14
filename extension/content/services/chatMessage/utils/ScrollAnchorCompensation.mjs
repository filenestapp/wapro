export function shouldPreserveBottomScroll(container, bottomThreshold = 24) {
  if (!container) {
    return false;
  }
  const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
  return distanceFromBottom <= bottomThreshold;
}

export function calculateScrollAnchorAdjustment(beforeTop, afterTop) {
  if (!Number.isFinite(beforeTop) || !Number.isFinite(afterTop)) {
    return 0;
  }
  return afterTop - beforeTop;
}

export function isLikelySearchFocusedMessage(message) {
  if (!message) {
    return false;
  }

  const className = typeof message.className === 'string' ? message.className : '';
  if (/highlight|selected|focus|search/i.test(className)) {
    return true;
  }

  if (message.getAttribute?.('aria-selected') === 'true') {
    return true;
  }

  return Boolean(message.querySelector?.([
    '[aria-selected="true"]',
    '[data-focus="true"]',
    '[data-focused="true"]',
    '[data-search-highlight]',
    '[class*="highlight"]',
    '[class*="selected"]',
    '[class*="focus"]',
    '[class*="search"]',
  ].join(',')));
}

export function chooseVisibleAnchorMessage(messages, viewportTop, viewportHeight) {
  const visibleMessages = Array.from(messages || []).filter((message) => {
    const rect = message.getBoundingClientRect?.();
    if (!rect) {
      return false;
    }
    return rect.bottom > viewportTop && rect.top < viewportTop + viewportHeight;
  });

  if (visibleMessages.length === 0) {
    return null;
  }

  const focusedMessage = visibleMessages.find(isLikelySearchFocusedMessage);
  if (focusedMessage) {
    return focusedMessage;
  }

  const viewportCenter = viewportTop + viewportHeight / 2;
  return visibleMessages.reduce((best, message) => {
    const rect = message.getBoundingClientRect();
    const bestRect = best.getBoundingClientRect();
    const distance = Math.abs((rect.top + rect.bottom) / 2 - viewportCenter);
    const bestDistance = Math.abs((bestRect.top + bestRect.bottom) / 2 - viewportCenter);
    return distance < bestDistance ? message : best;
  }, visibleMessages[0]);
}

export function createScrollAnchorState(container, messages) {
  if (!container) {
    return { active: false, anchor: null, beforeTop: null };
  }

  const containerRect = container.getBoundingClientRect?.();
  if (!containerRect) {
    return { active: false, anchor: null, beforeTop: null };
  }

  const anchor = chooseVisibleAnchorMessage(messages, containerRect.top, containerRect.height);
  if (!anchor) {
    return { active: false, anchor: null, beforeTop: null };
  }

  return {
    // Preserve the visible message during normal history loading as well as
    // search navigation. Injected controls change row heights in both cases.
    active: true,
    anchor,
    beforeTop: anchor.getBoundingClientRect?.().top ?? null,
  };
}
