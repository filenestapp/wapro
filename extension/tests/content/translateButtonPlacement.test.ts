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

  it('inserts after the compose input parent without a toolbar', () => {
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

  it('prefers the editor to an existing tool row', () => {
    const footer = document.createElement('footer');
    footer.innerHTML = `
      <div class="wa-plus-left-buttons">
        <button data-wa-plus-button="ai-assistant">AI Assistant</button>
        <button data-wa-plus-button="quick-reply">Quick Reply</button>
      </div>
      <div id="compose-parent">
        <div contenteditable="true" data-testid="conversation-compose-box-input"></div>
      </div>
    `;
    const translate = document.createElement('span');
    translate.id = 'translate';

    const inserted = insertTranslateButton(footer, translate);

    expect(inserted).toBe(true);
    const leftButtons = footer.querySelector('.wa-plus-left-buttons') as HTMLElement;
    expect(Array.from(leftButtons.children).map((child) => child.id || child.textContent?.trim())).toEqual([
      'AI Assistant',
      'Quick Reply',
    ]);
    expect(footer.querySelector('#compose-parent')?.nextElementSibling).toBe(translate);
  });

  it.each(['send', 'mic'])('keeps the group outside nested editor wrappers and before %s', (icon) => {
    const footer = document.createElement('footer');
    footer.innerHTML = `
      <div class="row">
        <button id="attach"></button>
        <div id="draft"><div><div contenteditable="true" data-lexical-editor="true"></div></div></div>
        <div id="native"><button><span data-icon="${icon}"></span></button></div>
      </div>`;
    const group = document.createElement('span');
    group.id = 'group';
    insertTranslateButton(footer, group);
    insertTranslateButton(footer, group);
    expect(Array.from(footer.querySelector('.row')!.children, el => el.id))
      .toEqual(['attach', 'draft', 'group', 'native']);
  });

  it('moves the same fallback group next to a direct editor child without leaving the footer', () => {
    const footer = document.createElement('footer');
    footer.innerHTML = '<div class="wa-plus-left-buttons"></div>';
    const group = document.createElement('span');
    expect(insertTranslateButton(footer, group)).toBe(true);
    expect(group.parentElement).toBe(footer.firstElementChild);
    footer.insertAdjacentHTML('beforeend', '<div contenteditable="true" data-tab="10"></div>');
    expect(insertTranslateButton(footer, group)).toBe(true);
    expect(footer.lastElementChild).toBe(group);
    expect(group.previousElementSibling).toBe(findConversationComposeInput(footer));
  });

  it('returns false when neither the tool row nor the compose input exists', () => {
    const footer = document.createElement('footer');
    const translate = document.createElement('span');

    expect(insertTranslateButton(footer, translate)).toBe(false);
  });
});
