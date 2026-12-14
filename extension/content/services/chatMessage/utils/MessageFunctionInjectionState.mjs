export function messageHasFunctionButtons(messageElement) {
  return !!messageElement?.querySelector?.('.wa-plus-message-functions');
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
