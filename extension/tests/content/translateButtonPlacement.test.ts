import { describe, expect, it } from 'vitest';
import {
  findConversationComposeInput,
  insertTranslateButton,
} from '../../content/services/ui/translateButtonPlacement';

describe('translate button placement', () => {
  it('finds the WhatsApp compose input by data-testid', () => {
    const footer = document.createElement('footer');
    footer.innerHTML = `
      <div class="compose-shell">
        <div class="compose-parent">
          <div contenteditable="true" data-testid="conversation-compose-box-input">hello</div>
        </div>
      </div>
    `;

    const input = findConversationComposeInput(footer);

    expect(input?.getAttribute('data-testid')).toBe('conversation-compose-box-input');
  });

  it('inserts translate button after the compose input parent', () => {
    const footer = document.createElement('footer');
    footer.innerHTML = `
      <div id="compose-parent">
        <div contenteditable="true" data-testid="conversation-compose-box-input"></div>
      </div>
      <div id="next-sibling"></div>
    `;
    const translate = document.createElement('span');
    translate.id = 'translate';

    const inserted = insertTranslateButton(footer, translate);

    expect(inserted).toBe(true);
    expect(Array.from(footer.children).map((child) => child.id)).toEqual([
      'compose-parent',
      'translate',
      'next-sibling',
    ]);
  });

  it('falls back to inserting translate button after quick reply', () => {
    const footer = document.createElement('footer');
    footer.innerHTML = `
      <div class="wa-plus-left-buttons">
        <button data-wa-plus-button="quick-reply">Quick Reply</button>
        <button data-wa-plus-button="ai-assistant">AI Assistant</button>
      </div>
    `;
    const translate = document.createElement('span');
    translate.id = 'translate';

    const inserted = insertTranslateButton(footer, translate);

    expect(inserted).toBe(true);
    const leftButtons = footer.querySelector('.wa-plus-left-buttons') as HTMLElement;
    expect(Array.from(leftButtons.children).map((child) => child.id || child.textContent?.trim())).toEqual([
      'Quick Reply',
      'translate',
      'AI Assistant',
    ]);
  });

  it('returns false when neither compose input nor quick reply exists', () => {
    const footer = document.createElement('footer');
    const translate = document.createElement('span');

    expect(insertTranslateButton(footer, translate)).toBe(false);
  });
});
