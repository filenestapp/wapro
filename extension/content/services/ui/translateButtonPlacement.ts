export function findConversationComposeInput(root: ParentNode = document): HTMLElement | null {
  return root.querySelector('[contenteditable="true"][data-testid="conversation-compose-box-input"]') as HTMLElement | null;
}

function findQuickReplyButton(root: ParentNode): HTMLElement | null {
  return root.querySelector('[data-wa-plus-button="quick-reply"], .wa-plus-left-buttons .wa-btn-warning') as HTMLElement | null;
}

export function insertTranslateButton(footer: HTMLElement, translateButton: HTMLElement): boolean {
  const composeInput = findConversationComposeInput(footer);
  const composeInputParent = composeInput?.parentElement;
  if (composeInputParent) {
    composeInputParent.insertAdjacentElement('afterend', translateButton);
    return true;
  }

  const quickReplyButton = findQuickReplyButton(footer);
  if (quickReplyButton) {
    quickReplyButton.insertAdjacentElement('afterend', translateButton);
    return true;
  }

  return false;
}
