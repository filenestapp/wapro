import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SmartReplyButtonsUI } from '../../content/services/ui/SmartReplyButtonsUI';
import { ActiveChatService } from '../../content/services/ActiveChatService';
import { PermissionService } from '../../content/services/PermissionService';
import { TranslateService } from '../../content/services/TranslateService';
import { PluginManager } from '../../content/services/smartReply/managers/PluginManager';
import { contentI18n } from '../../content/services/i18nService';
import { toast } from '../../content/utils/toastUtils';
import { ensureWAProUI } from '../../content/utils/waProUI';

const editor = '<div id="draft"><div role="textbox" contenteditable="true"></div></div>';
const footer = `<footer><button id="attachment"></button>${editor}<button id="send"></button></footer>`;
const select = () => document.querySelector<HTMLButtonElement>('#wa-plus-lang-select')!;
const button = () => select().previousElementSibling as HTMLButtonElement;
const ui = SmartReplyButtonsUI.getInstance();
const wa = { setInputText: vi.fn(), sendMessage: vi.fn() };
const config = {
  showSmartReplyBtn: true, showTranslateBtn: true, showScreenshotBtn: true,
  showQuickReplyBtn: true, showAIAnalysisBtn: true, showSettingsBtn: true,
};
let activeId: string;

function activate(id: string, language?: string) {
  activeId = id;
  ui.setChatId(wa, id, language ? { language } : undefined);
  ui.insertSmartReplyButtons();
}

function choose(language: string) {
  select().click();
  document.querySelector<HTMLElement>(`[role="option"][id$="-${language}"]`)!.click();
}

describe('pre-send translation', () => {
  beforeEach(() => {
    vi.spyOn(ActiveChatService.getInstance(), 'getCurrentActiveChatId').mockImplementation(() => activeId);
    vi.spyOn(PluginManager.getInstance(), 'displayPluginsInChat').mockResolvedValue(undefined);
    vi.spyOn(PermissionService.getInstance(), 'has').mockReturnValue(true);
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    vi.spyOn(toast, 'warning').mockImplementation(() => {});
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(TranslateService.getInstance(), 'translateMessage').mockResolvedValue({
      success: true, messageId: '', timestamp: 1, originalText: 'one\ntwo',
      targetLanguage: 'fr', translatedText: 'un\ndeux',
    });
    document.body.innerHTML = `<main id="main">${footer}</main>`;
    ui.updateButtons(config);
  });

  afterEach(() => {
    ui.removeSmartReplyButtons();
    contentI18n.setLanguage('en');
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('uses the visible target without initial contact data and fills only the current draft', async () => {
    const post = vi.spyOn(window, 'postMessage');
    activate('alpha');
    choose('fr');
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      type: 'UPDATE_CONTACT_LANGUAGE', payload: { contactId: 'alpha', language: 'fr' },
    }), '*');
    const input = document.querySelector<HTMLElement>('[contenteditable]')!;
    input.innerText = 'one\ntwo';
    input.focus();
    expect(button().dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))).toBe(false);
    button().click();
    await Promise.resolve();
    expect(document.activeElement).toBe(input);
    expect(TranslateService.getInstance().translateMessage).toHaveBeenCalledWith('', 'one\ntwo', 'fr', 'alpha');
    expect(wa.setInputText).toHaveBeenCalledWith('un\ndeux', 'alpha');
    expect(wa.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps keyboard search out of the composer and closes the popup on chat changes', () => {
    contentI18n.setLanguage('zh');
    activate('alpha', 'en');
    const hostKey = vi.fn();
    document.body.addEventListener('keydown', hostKey);
    try {
      select().click();
      const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      expect(input.placeholder).toBe('搜索语言...');
      input.value = 'zh';
      input.dispatchEvent(new Event('input'));
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      expect(input.dispatchEvent(enter)).toBe(false);
      expect(hostKey).not.toHaveBeenCalled();
      expect(select().textContent).toBe('🇨🇳 ZH');
      expect(document.activeElement).toBe(select());
      expect(TranslateService.getInstance().translateMessage).not.toHaveBeenCalled();
      expect(wa.sendMessage).not.toHaveBeenCalled();
      select().click();
      activate('beta', 'ja');
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(select().textContent).toBe('🇯🇵 JA');
    } finally {
      document.body.removeEventListener('keydown', hostKey);
    }
  });

  it('preserves the empty draft and permission checks', () => {
    activate('alpha');
    button().click();
    expect(toast.warning).toHaveBeenCalledWith('Input is empty');
    document.querySelector<HTMLElement>('[contenteditable]')!.innerText = 'draft';
    vi.mocked(PermissionService.getInstance().has).mockReturnValue(false);
    button().click();
    expect(PermissionService.getInstance().has).toHaveBeenCalledWith('translate');
    expect(toast.error).toHaveBeenCalledWith('No permission');
    expect(TranslateService.getInstance().translateMessage).not.toHaveBeenCalled();
    expect(wa.setInputText).not.toHaveBeenCalled();
    expect(wa.sendMessage).not.toHaveBeenCalled();
  });

  it('protects the language from editor shrink and retains the full narrow-row tooltip', () => {
    ensureWAProUI();
    activate('alpha', 'en');
    const target = select();
    expect(getComputedStyle(target.parentElement!).flexShrink).toBe('0');
    expect(parseFloat(getComputedStyle(target).minWidth)).toBeGreaterThanOrEqual(60);
    expect(target.title).toContain('English');
    choose('id');
    expect(select()).toBe(target);
    expect(target.title).toContain('Bahasa Indonesia');
  });

  it('updates a reused footer across chats and UI languages without duplicating the tools', () => {
    activate('alpha', 'fr');
    const tools = document.querySelector('.wa-plus-smart-buttons');
    choose('id');
    contentI18n.setLanguage('zh');
    ui.updateLanguageUI();
    expect(button().textContent).toContain('发出前译成');
    expect(select().value).toBe('id');
    activate('beta', 'ja');
    ui.insertSmartReplyButtons();
    expect(select().value).toBe('ja');
    expect(document.querySelectorAll('#wa-plus-lang-select')).toHaveLength(1);
    expect(document.querySelector('.wa-plus-smart-buttons')).toBe(tools);
    activate('gamma');
    expect(select().value).toBe('en');
  });

  it('blocks stale actions while the next chat is waiting for activation', async () => {
    activate('alpha', 'fr');
    const post = vi.spyOn(window, 'postMessage');
    select().click();
    activeId = 'beta';
    document.querySelector<HTMLElement>('[role="option"][id$="-zh"]')!.click();
    button().click();
    expect(post).not.toHaveBeenCalled();
    expect(TranslateService.getInstance().translateMessage).not.toHaveBeenCalled();
    document.querySelector('footer')!.outerHTML = footer;
    await Promise.resolve();
    expect(select()).toBeNull();
    activate('beta', 'de');
    expect(select().value).toBe('de');
  });

  it('moves from the toolbar to a late editor, survives a cloned footer and cleans up on toggle', async () => {
    document.querySelector('#draft')!.remove();
    activate('alpha');
    await Promise.resolve();
    expect(select().closest('.wa-plus-smart-buttons')).toBeTruthy();
    choose('fr');
    document.querySelector('#send')!.insertAdjacentHTML('beforebegin', editor);
    await Promise.resolve();
    const group = select().parentElement!;
    expect(group.nextElementSibling?.id).toBe('send');
    const old = document.querySelector('footer')!;
    old.replaceWith(old.cloneNode(true));
    await Promise.resolve();
    expect(document.querySelectorAll('#wa-plus-lang-select')).toHaveLength(1);
    expect(select().parentElement).toBe(group);
    ui.updateButtons({ ...config, showTranslateBtn: false });
    document.querySelector('footer')!.outerHTML = footer;
    await Promise.resolve();
    expect(select()).toBeNull();
    ui.updateButtons(config);
    expect(select().value).toBe('fr');
    ui.removeSmartReplyButtons();
    document.querySelector('footer')!.outerHTML = footer;
    await Promise.resolve();
    expect(select()).toBeNull();
  });

  it('tracks editability changes without replacing the selector or moving focus on draft edits', async () => {
    activate('alpha', 'fr');
    const input = document.querySelector<HTMLElement>('[contenteditable]')!;
    const target = select();
    input.setAttribute('contenteditable', 'false');
    await Promise.resolve();
    expect(target.closest('.wa-plus-smart-buttons')).toBeTruthy();
    input.setAttribute('contenteditable', 'true');
    await Promise.resolve();
    expect(target.parentElement?.nextElementSibling?.id).toBe('send');
    target.focus();
    input.textContent = 'edited draft';
    await Promise.resolve();
    expect(select()).toBe(target);
    expect(document.activeElement).toBe(target);
  });

  it('recovers from a missing footer without requiring quick replies or touching search', async () => {
    document.body.innerHTML = '<div contenteditable="true" role="textbox"></div><main id="main"></main>';
    ui.updateButtons({ ...config, showQuickReplyBtn: false });
    activate('alpha', 'es');
    expect(select()).toBeNull();
    document.querySelector('#main')!.innerHTML = footer;
    await Promise.resolve();
    expect(select().parentElement?.previousElementSibling?.id).toBe('draft');
    expect(select().value).toBe('es');
    expect(document.querySelector('.wa-plus-smart-buttons')).toBeNull();
  });
});
