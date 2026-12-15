export function findConversationComposeInput(root: ParentNode = document): HTMLElement | null {
  return root.querySelector('[contenteditable="true"][data-testid="conversation-compose-box-input"]') as HTMLElement | null;
}

function findToolRow(root: ParentNode): HTMLElement | null {
  return root.querySelector('.wa-plus-left-buttons') as HTMLElement | null;
}

/**
 * Puts the translate control at the end of the WA Pro tool row above the
 * message box, so all WA Pro tools sit together. Without a tool row it goes
 * right after the compose input instead.
 */
export function insertTranslateButton(footer: HTMLElement, translateButton: HTMLElement): boolean {
  const toolRow = findToolRow(footer);
  if (toolRow) {
    toolRow.appendChild(translateButton);
    return true;
  }

  const composeInput = findConversationComposeInput(footer);
  const composeInputParent = composeInput?.parentElement;
  if (composeInputParent) {
    composeInputParent.insertAdjacentElement('afterend', translateButton);
    return true;
  }

  return false;
}
