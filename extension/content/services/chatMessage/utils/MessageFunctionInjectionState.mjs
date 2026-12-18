export function messageHasFunctionButtons(messageElement) {
  return Array.from(messageElement.querySelectorAll('.wa-plus-message-functions')).some(
    (bar) => bar.closest('[data-id], [data-message-id]') === messageElement,
  );
}

export function shouldInjectMessageFunctions(rawId, processedMessages, messageElement) {
  if (!rawId) {
    return false;
  }
  if (messageHasFunctionButtons(messageElement)) {
    return false;
  }
  return true;
}
