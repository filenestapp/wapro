import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMessageObserverUI } from '../../content/services/chatMessage/ChatMessageObserverUI';
import { PermissionService } from '../../content/services/PermissionService';
import { IconManager } from '../../content/services/chatMessage/managers/IconManager';
import { MessageIdMappingService } from '../../content/services/MessageIdMappingService';
import { findMessageFunctionInsertionPoint } from '../../content/services/chatMessage/utils/MessageInsertionPoint.mjs';
import { MainUI } from '../../content/services/ui/MainUI';
import { ensureWAProUI } from '../../content/utils/waProUI';

const toolbar = '.wa-plus-message-functions';
const row = (id: string) => `<div data-message-id="${id}"><div data-testid="msg-container">Text</div></div>`;
const mount = () => {
  document.body.innerHTML = `<div id="main"><div class="copyable-area"><div tabindex="0">${row('a')}</div></div></div>`;
};
const settle = async () => { await vi.advanceTimersByTimeAsync(800); };

describe('per-message controls', () => {
  let ui: ChatMessageObserverUI;
  beforeEach(() => {
    vi.useFakeTimers();
    ensureWAProUI();
    ui = ChatMessageObserverUI.getInstance();
    ui.init();
    vi.spyOn(PermissionService.getInstance(), 'has').mockReturnValue(true);
    vi.spyOn(IconManager.getInstance(), 'loadSVGIcon').mockResolvedValue('<svg></svg>');
    vi.spyOn(MessageIdMappingService.getInstance(), 'preloadForChat').mockResolvedValue(undefined);
    vi.spyOn(MessageIdMappingService.getInstance(), 'resolveCached').mockImplementation(async id => id);
    ui.setCurrentChatId('chat-a');
  });

  afterEach(() => {
    ui.init();
    document.body.replaceChildren();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders controls on Free and gates paid work before accessing message text', async () => {
    const has = vi.mocked(PermissionService.getInstance().has);
    has.mockImplementation(name => name === 'translate');
    const panel = vi.spyOn(MainUI.getInstance(), 'sendToIframe').mockImplementation(m => m);
    const ai = vi.spyOn(ui as any, 'handleAIAutoReplyClick').mockResolvedValue(undefined);
    const run = vi.spyOn(ui as any, 'handleFunctionClick').mockResolvedValue(undefined);
    const list = vi.spyOn(ui as any, 'showActionsDropdown').mockResolvedValue(undefined);
    ui.setCustomData({ functions: [{ name: 'translate' }, { name: 'email' }, { name: 'todo' }] } as any);
    mount();
    ui.initializeChatMessageObserver();
    await settle();
    expect(document.querySelectorAll(toolbar)).toHaveLength(1);
    const click = (name: string) => document.querySelector<HTMLButtonElement>('.wa-plus-function-' + name)!.click();
    for (const action of ['email', 'todo', 'ai-autoreply', 'more']) click(action);
    expect(ai).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    expect(panel).toHaveBeenCalledTimes(4);
    expect(panel).toHaveBeenCalledWith({ type: 'MESSAGE_ACTION_LOCKED' });
    click('translate');
    expect(run).toHaveBeenCalledOnce();
    has.mockReturnValue(true);
    click('ai-autoreply');
    click('more');
    expect(ai).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledOnce();
    has.mockReturnValue(false);
    click('ai-autoreply');
    click('translate');
    expect(ai).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce();
    expect(panel).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(5000);
    expect(document.querySelectorAll(toolbar)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('styles both row markers and keeps hidden controls keyboard reachable', () => {
    const css = document.querySelector('#wa-pro-ui-styles')!.textContent!;
    expect(css).toContain('[data-message-id]:hover');
    expect(css.match(/\.wa-plus-message-functions\s*\{[^}]+\}/)?.[0]).not.toContain('visibility: hidden');
  });

  it('waits for late chat mounting and restores each recycled bubble only once', async () => {
    ui.initializeChatMessageObserver();
    await settle();
    mount();
    await settle();
    const owner = document.querySelector<HTMLElement>('[data-message-id]')!;
    expect(owner.querySelectorAll(toolbar)).toHaveLength(1);
    owner.dataset.messageId = 'b';
    await settle();
    expect(owner.querySelectorAll(toolbar)).toHaveLength(1);
    expect(owner.querySelector(toolbar)?.getAttribute('data-wa-plus-raw-id')).toBe('b');
    owner.querySelector(toolbar)!.remove();
    await settle();
    expect(owner.querySelectorAll(toolbar)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    const count = vi.mocked(IconManager.getInstance().loadSVGIcon).mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(IconManager.getInstance().loadSVGIcon).toHaveBeenCalledTimes(count);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('handles an ID on the bubble itself without borrowing nested controls', async () => {
    mount();
    const parent = document.querySelector<HTMLElement>('[data-message-id]')!;
    parent.innerHTML = '<div data-message-id="child" data-testid="msg-container">Text</div>';
    const child = parent.firstElementChild!;
    expect(findMessageFunctionInsertionPoint(parent)).toBeNull();
    expect(findMessageFunctionInsertionPoint(child)).toBe(child);
    ui.initializeChatMessageObserver();
    await vi.advanceTimersByTimeAsync(5000);
    expect(child.querySelectorAll(toolbar)).toHaveLength(1);
    expect(child.querySelector(toolbar)?.getAttribute('data-wa-plus-raw-id')).toBe('child');
  });

  it('stops waiting when a chat closes before the message list mounts', async () => {
    ui.initializeChatMessageObserver();
    ui.init();
    mount();
    await settle();
    expect(document.querySelector(toolbar)).toBeNull();
    expect(ui.isObserving()).toBe(false);
  });

  it('reconnects when the host replaces the whole pane without changing chats', async () => {
    mount();
    ui.initializeChatMessageObserver();
    await settle();
    mount();
    await settle();
    expect(document.querySelectorAll(toolbar)).toHaveLength(1);
    ui.disconnect();
    expect(document.querySelector(toolbar)).toBeNull();
  });

  it('ignores clicks on a recycled row until its toolbar has the new target', async () => {
    mount();
    ui.initializeChatMessageObserver();
    await settle();
    const owner = document.querySelector<HTMLElement>('[data-message-id]')!;
    const more = owner.querySelector<HTMLButtonElement>('.wa-plus-function-more')!;
    const action = vi.fn();
    more.onclick = action;
    owner.dataset.messageId = 'new';
    more.click();
    expect(action).not.toHaveBeenCalled();
    await settle();
    expect(owner.querySelector(toolbar)?.getAttribute('data-wa-plus-message-id')).toBe('new');
  });
});
