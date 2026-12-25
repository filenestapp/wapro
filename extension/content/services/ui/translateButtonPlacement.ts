import { closeLanguagePicker } from '../../../src/components/ui/languagePicker';

/** Also a picture or a mention without a text. */
export const isComposerOccupied = (editor: HTMLElement): boolean =>
  !!editor.textContent || !!editor.querySelector('img, [contenteditable="false"]');

export function findConversationComposeInput(root: ParentNode = document): HTMLElement | null {
  const scope = root === document ? document.querySelector('#main') || document : root;
  const footer = scope instanceof HTMLElement && scope.matches('footer') ? scope : scope.querySelector('footer');
  return (footer || scope).querySelector<HTMLElement>('[contenteditable="true"][data-testid="conversation-compose-box-input"]')
    || footer?.querySelector<HTMLElement>('[contenteditable="true"]:is([data-tab="10"], [data-lexical-editor="true"], [role="textbox"])')
    || null;
}

// Walk out of Lexical's nested wrappers to the sibling of the native action area.
// The editor itself can also be a direct child of the composer row.
function editorBranch(footer: HTMLElement, input: HTMLElement, group: HTMLElement): HTMLElement {
  const action = 'button, [role="button"], [data-icon]';
  const fallback = input.parentElement === footer ? input : input.parentElement;
  let branch = input;
  let rowChild: HTMLElement | undefined;
  while (branch.parentElement) {
    const row = branch.parentElement;
    const next = branch.nextElementSibling === group ? group.nextElementSibling : branch.nextElementSibling;
    if (next?.matches(action) || next?.querySelector(action)) return branch;
    const style = getComputedStyle(row);
    if (!rowChild && style.display.includes('flex') && !style.flexDirection.startsWith('column')) {
      rowChild = branch;
    }
    if (row === footer) break;
    branch = row;
  }
  return rowChild || fallback || input;
}

export function insertTranslateButton(footer: HTMLElement, group: HTMLElement): boolean {
  // A cloned footer can include inert copies of our controls.
  footer.querySelectorAll('[data-wa-plus-button="translate"]').forEach((copy) => {
    if (copy !== group) copy.remove();
  });
  const input = findConversationComposeInput(footer);
  if (input) {
    const anchor = editorBranch(footer, input, group);
    if (anchor.nextElementSibling !== group) anchor.after(group);
    return true;
  }

  // The outer toolbar wraps when the other tools leave too little room.
  const tools = footer.querySelector('.wa-plus-smart-buttons') || footer.querySelector('.wa-plus-left-buttons');
  if (!tools) {
    group.remove();
    return false;
  }
  if (group.parentElement !== tools) tools.appendChild(group);
  return true;
}

// WhatsApp may replace just the editor, the entire footer, or its parent.
// Watch direct ancestor replacements without observing the message stream.
export function mountTranslateButton(group: HTMLElement, isCurrent: () => boolean): () => void {
  const picker = group.querySelector<HTMLButtonElement>('.wa-pro-lang-select');
  const label = group.querySelector<HTMLElement>('button span:last-child');
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
    if (label) label.hidden = entry.contentRect.width < 480;
  });
  let footer: HTMLElement | null;
  const observer = new MutationObserver((records) => {
    if (!footer && isCurrent()) {
      const addedFooter = records.some(record => Array.from(record.addedNodes).some(node =>
        node instanceof Element && (node.matches('footer') || node.querySelector('footer'))));
      if (!addedFooter) return;
    }
    // Typing in the current editor does not change the placement.
    if (records.every(({ target, type }) => type === 'childList' && target instanceof Element
      && target.closest('[contenteditable="true"]'))) return;
    place();
  });

  function place() {
    observer.disconnect();
    resize?.disconnect();
    if (!isCurrent()) {
      group.remove();
      return;
    }
    const main = document.querySelector('#main') || document.body;
    footer = main.querySelector('footer');
    if (!footer) {
      group.remove();
      observer.observe(document.body, { subtree: true, childList: true });
      return;
    }

    insertTranslateButton(footer, group);
    if (group.parentElement) resize?.observe(group.parentElement);
    observer.observe(footer, {
      subtree: true, childList: true,
      attributeFilter: ['contenteditable', 'data-testid', 'data-lexical-editor', 'role', 'data-tab'],
    });
    for (let node = footer.parentElement; node; node = node.parentElement) {
      observer.observe(node, { childList: true });
    }
  }

  place();
  return () => {
    observer.disconnect();
    resize?.disconnect();
    if (picker) closeLanguagePicker(picker);
    group.remove();
  };
}
