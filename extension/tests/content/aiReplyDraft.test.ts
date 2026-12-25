import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMessageObserverUI } from '../../content/services/chatMessage/ChatMessageObserverUI';
import { IconManager } from '../../content/services/chatMessage/managers/IconManager';
import { MessageIdMappingService } from '../../content/services/MessageIdMappingService';
import { MessageService } from '../../content/services/message/MessageService';
import { SmartReplyButtonsUI } from '../../content/services/ui/SmartReplyButtonsUI';
import { PermissionService } from '../../content/services/PermissionService';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { iframeWorkflowService } from '../../content/services/iframeWorkflowService';
import { toast } from '../../content/utils/toastUtils';
import { t } from '../../content/services/i18nService';
import { apiClient } from '../../src/services/apiClient';
import { whatsappService } from '../../src/services/whatsapp';
import { settingService } from '../../src/services/settingService';
import { knowledgeService } from '../../src/services/knowledgeService';

const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock('../../src/services/authService', () => ({
  authService: { isAuthenticated: () => auth.signedIn },
}));
vi.mock('../../src/services/billingService', () => ({ getCachedSubscriptionSnapshot: () => null }));

const chat = 'alpha@c.us';
const id = 'false_alpha@c.us_short';
const target = { id, serialized: id, type: 'chat', chatId: chat, body: 'Question', timestamp: 1, t: 1 };
const reply = { type: 'reply', replyContent: 'First line\nNext line' };
const ok = () => Response.json({ code: 0, data: reply });
const settle = () => vi.advanceTimersByTimeAsync(1000);
const fetchFixture = vi.fn();
let editor: HTMLElement;
let button: HTMLButtonElement;
let ui: ChatMessageObserverUI;
const wa = {
  getChatMessage: vi.fn(), getMessageById: vi.fn(), getActiveChatId: vi.fn(),
  setInputText: vi.fn(), sendMessage: vi.fn(),
};

describe('per-message AI reply from bubble through panel and HTTP client to editable composer', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    auth.signedIn = true;
    apiClient.setSignedInCheck(() => auth.signedIn);
    vi.stubGlobal('fetch', fetchFixture.mockImplementation(ok));
    vi.spyOn(toast, 'success').mockImplementation(() => {});
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    vi.spyOn(toast, 'warning').mockImplementation(() => {});
    vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({ code: 0 } as any);
    vi.spyOn(PermissionService.getInstance(), 'has').mockReturnValue(true);
    vi.spyOn(IconManager.getInstance(), 'loadSVGIcon').mockResolvedValue('<svg></svg>');
    const mappings = MessageIdMappingService.getInstance();
    vi.spyOn(mappings, 'preloadForChat').mockResolvedValue(undefined);
    vi.spyOn(mappings, 'resolveCached').mockImplementation(async raw => raw);
    vi.spyOn(mappings, 'resolve').mockResolvedValue(id);
    vi.spyOn(SmartReplyButtonsUI.getInstance(), 'isCurrentChat').mockImplementation(value => value === chat);
    vi.spyOn(settingService, 'get').mockResolvedValue(undefined);
    vi.spyOn(knowledgeService, 'list').mockResolvedValue([
      { title: 'Info', answer: 'Text' }, { title: 'Action', answer: 'lookup', answerType: 'workflow' },
    ]);

    // Only replace the two cross-window hops. Keep the real panel, access
    // checks, request serializer and response/error handling in the path.
    const send = vi.spyOn(whatsappService, 'sendToContent').mockImplementation(() => {});
    vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockImplementation(async message => {
      const requestId = 'fixture-' + send.mock.calls.length;
      await whatsappService.handleMessage(new MessageEvent('message', {
        source: window, data: { ...message, requestId, response: 'API_RESPONSE' },
      }));
      const response = send.mock.calls.find(([type, , key]) => type === 'API_RESPONSE' && key === requestId);
      return { type: 'API_RESPONSE', payload: response?.[1] };
    });
    wa.getMessageById.mockResolvedValue(target);
    wa.getChatMessage.mockResolvedValue([{ ...target, id: 'old' }, { ...target, chatId: 'other' }]);
    wa.getActiveChatId.mockResolvedValue(chat);
    wa.setInputText.mockImplementation(async text => {
      editor.textContent = text;
      return { text };
    });
    document.body.innerHTML = '<div id="main"><div class="copyable-area"><div tabindex="0">' +
      '<div data-message-id="short"><div data-testid="msg-container"><span data-testid="selectable-text">Visible</span></div></div>' +
      '</div></div><footer><div role="textbox" contenteditable="true"></div></footer></div>';
    editor = document.querySelector('[role=textbox]')!;
    ui = ChatMessageObserverUI.getInstance();
    ui.init();
    ui.setCurrentChatId(chat, wa as any);
    ui.initializeChatMessageObserver();
    await settle();
    button = document.querySelector('.wa-plus-function-ai-autoreply')!;
  });

  afterEach(() => {
    expect(wa.sendMessage).not.toHaveBeenCalled();
    expect(iframeWorkflowService.executeWorkflowViaIframe).not.toHaveBeenCalled();
    expect(button?.disabled).toBe(false);
    ui.init();
    document.body.replaceChildren();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolves the clicked key and applies a single direct draft even on a double click', async () => {
    button.click();
    button.click();
    await settle();
    expect(wa.getMessageById).toHaveBeenCalledWith(id, false);
    expect(wa.getChatMessage).toHaveBeenCalledWith(chat, { direction: 'before', id, count: 10 });
    expect(fetchFixture).toHaveBeenCalledOnce();
    const [url, request] = fetchFixture.mock.calls[0];
    expect(url).toMatch(/\/user\/ai\/assistant\/analyze$/);
    expect(JSON.parse(request.body)).toEqual({
      chatId: chat, messageText: 'Question', round: 1, maxRounds: 1, forceReply: true,
      contextMessages: [{ ...target, id: 'old' }], knowledgeBase: [{ title: 'Info', answer: 'Text' }],
    });
    expect(wa.setInputText).toHaveBeenCalledExactlyOnceWith(reply.replyContent, chat);
    expect(editor.textContent).toBe(reply.replyContent);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(t('aiAssistantDraftFilled'));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('recognizes multiline composer markup and emoji without modifying them', async () => {
    const replyContent = 'Hello 🙂\n\nNext';
    fetchFixture.mockResolvedValue(Response.json({ code: 0, data: { type: 'reply', replyContent } }));
    const html = '<p>Hello <img alt="🙂"></p><p><br></p><p>Next</p>';
    wa.setInputText.mockImplementationOnce(async () => { editor.innerHTML = html; });
    button.click();
    await settle();
    expect(editor.innerHTML).toBe(html);
    expect(toast.success).toHaveBeenCalledOnce();
  });

  it('keeps blank workflow IDs as text but excludes workflows and invalid IDs', async () => {
    const text = [
      { title: 'Empty', answer: 'A', workflowId: '' },
      { title: 'Blank', answer: 'B', workflowId: '  ' },
    ];
    vi.mocked(knowledgeService.list).mockResolvedValueOnce([
      ...text,
      { title: 'Hidden', answer: 'C', workflowId: 'run' },
      { title: 'Action', answerType: 'workflow', workflowId: '' },
      { title: 'Invalid', answer: 'D', workflowId: 0 },
    ] as any);
    button.click();
    await settle();
    expect(JSON.parse(fetchFixture.mock.calls[0][1].body).knowledgeBase).toEqual(text);
  });

  it.each([
    ['<p>Hello <img alt="🙂"><br></p><p>Next<br></p>', 'Hello 🙂\nNext', true],
    ['<p>Hello<br>World<br></p><p><br></p><p>Next</p>', 'Hello\nWorld\n\nNext', true],
    ['<p>Hello<br></p><p>Next</p>', 'Hello\n\nNext', false],
    ['<p>Hello<br><br></p><p>Next</p>', 'Hello\n\nNext', true],
  ] as const)('checks paragraph breaks in %s', async (html, replyContent, applied) => {
    fetchFixture.mockResolvedValue(Response.json({ code: 0, data: { type: 'reply', replyContent } }));
    wa.setInputText.mockImplementationOnce(async () => { editor.innerHTML = html; });
    button.click();
    await settle();
    expect(editor.innerHTML).toBe(html);
    expect(toast.success).toHaveBeenCalledTimes(applied ? 1 : 0);
    if (!applied) expect(toast.error).toHaveBeenCalledWith(t('aiDraftNotApplied'));
  });

  it('waits for the original editor to render and never writes twice', async () => {
    wa.setInputText.mockImplementationOnce(async text => {
      setTimeout(() => { editor.textContent = text; }, 250);
    });
    button.click();
    await settle();
    expect(wa.setInputText).toHaveBeenCalledOnce();
    expect(toast.success).toHaveBeenCalledOnce();
  });

  it('does not use visible text on an explicit offline response', async () => {
    wa.getMessageById.mockResolvedValue('OFFLINE');
    button.click();
    await settle();
    expect(fetchFixture).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledOnce();
  });

  it('uses only selectable text if the message has left the local store', async () => {
    wa.getMessageById.mockResolvedValue(null);
    button.click();
    await settle();
    expect(JSON.parse(fetchFixture.mock.calls[0][1].body).messageText).toBe('Visible');
    expect(editor.textContent).toBe(reply.replyContent);
  });

  it('ignores thumbnails and timestamps when no caption or selectable text exists', async () => {
    document.querySelector('[data-testid=selectable-text]')!.remove();
    document.querySelector('[data-testid=msg-container]')!.append('08:00');
    wa.getMessageById.mockResolvedValue({ ...target, isMedia: true, body: 'thumbnail' });
    button.click();
    await settle();
    expect(toast.warning).toHaveBeenCalledWith(t('aiDraftMissing'));
    expect(fetchFixture).not.toHaveBeenCalled();
  });

  it.each(['early switch', 'cross-chat key', 'existing edit', 'emoji'])('skips analysis on %s', async scenario => {
    if (scenario === 'early switch') {
      vi.mocked(MessageIdMappingService.getInstance().resolve).mockImplementation(async () => {
        ui.setCurrentChatId('other', wa as any);
        return id;
      });
    } else if (scenario === 'cross-chat key') {
      vi.mocked(MessageIdMappingService.getInstance().resolve).mockResolvedValue('false_other@c.us_short');
    } else {
      editor.innerHTML = scenario === 'emoji' ? '<img alt="🙂">' : 'my draft';
    }
    button.click();
    await settle();
    expect(fetchFixture).not.toHaveBeenCalled();
    expect(wa.setInputText).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['chat', 'editor', 'edit', 'OFFLINE', 'permissions'])('discards a response after a change to %s', async change => {
    fetchFixture.mockImplementationOnce(async () => {
      if (change === 'permissions') vi.mocked(PermissionService.getInstance().has).mockReturnValue(false);
      if (change === 'chat') ui.setCurrentChatId('other', wa as any);
      if (change === 'editor') editor.replaceWith(editor.cloneNode());
      if (change === 'edit') editor.textContent = 'unsent';
      if (change === 'OFFLINE') wa.getActiveChatId.mockResolvedValue('OFFLINE');
      return ok();
    });
    button.click();
    await settle();
    expect(fetchFixture).toHaveBeenCalledOnce();
    expect(wa.setInputText).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(t(change === 'edit' ? 'aiDraftOccupied' : 'aiDraftCancelled'));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([false, 'OFFLINE', undefined, { success: false }, { text: reply.replyContent }])(
    'never reports success for an unapplied write (%j)', async result => {
      wa.setInputText.mockResolvedValue(result);
      button.click();
      await settle();
      expect(wa.setInputText).toHaveBeenCalledOnce();
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(t('aiDraftNotApplied'));
      expect(toast.success).not.toHaveBeenCalled();
    });

  it.each([
    { type: 'workflow', workflowId: 'lookup' }, { ...reply, workflowId: 'lookup' },
    { type: 'reply', replyContent: { message: 'Other', to: ['other'] } }, { type: 'skip' },
    { type: 'reply', replyContent: 'OFFLINE' }, { type: 'reply', replyContent: '   ' },
    { type: 'reply', replyContent: '{"type":"workflow"}' },
  ])('rejects non-reply data %j', async data => {
    fetchFixture.mockResolvedValue(Response.json({ code: 0, data }));
    button.click();
    await settle();
    expect(fetchFixture).toHaveBeenCalledOnce();
    expect(wa.setInputText).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(t('aiDraftNoReply'));
  });

  it('reports the 500 once without a canned reply and permits a later manual retry', async () => {
    fetchFixture.mockResolvedValueOnce(Response.json({ code: 500, message: 'No valid JSON' }, { status: 500 }));
    button.click();
    await settle();
    expect(wa.setInputText).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(t('aiAssistantDraftFailed'));
    expect(button.disabled).toBe(false);
    button.click();
    await settle();
    expect(fetchFixture).toHaveBeenCalledTimes(2);
    expect(editor.textContent).toBe(reply.replyContent);
  });

  it.each([
    [0, 'SIGN_IN_REQUIRED', 'billing:open-upgrade'],
    [401, 'INVALID_TOKEN', 'billing:open-auth'],
    [403, 'EMAIL_VERIFICATION_REQUIRED', 'billing:email-verification-required'],
    [402, 'UPGRADE_REQUIRED', 'billing:open-upgrade'],
    [429, 'AI_QUOTA_EXCEEDED', 'billing:open-upgrade'],
  ] as const)('shows one prompt for %s %s', async (status, code, event) => {
    auth.signedIn = status !== 0;
    if (status) fetchFixture.mockResolvedValue(Response.json({ code, remaining: 0, limit: 50 }, { status }));
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    button.click();
    await settle();
    expect(fetchFixture).toHaveBeenCalledTimes(status ? 1 : 0);
    expect(whatsappService.sendToContent).toHaveBeenCalledWith('OPEN_WAPRO_DRAWER');
    const prompts = dispatch.mock.calls.map(([e]) => e as CustomEvent).filter(e => e.type.startsWith('billing:'));
    expect(prompts.map(e => e.type)).toEqual([event]);
    if (status === 429) expect(prompts[0].detail).toEqual({ code, remaining: 0, limit: 50 });
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(wa.setInputText).not.toHaveBeenCalled();
  });

  it('keeps draft mode isolated even when the bridge returns a workflow or cancellation directly', async () => {
    const proxy = vi.mocked(ApiProxyService.getInstance().sendToIframe);
    for (const payload of [
      { success: true, data: { type: 'workflow', workflowId: 'action' } },
      { success: false, error: 'Request cancelled' },
      { success: true, code: 'OFFLINE', data: reply },
    ]) {
      proxy.mockResolvedValueOnce({ type: 'API_RESPONSE', payload });
      const failure = vi.fn();
      const result = await MessageService.getInstance().setWAPro(wa as any)
        .processAIAssistantConversation(target, target.body, chat, {}, { mode: 'draft', onDraftFailure: failure });
      expect(result).toBeNull();
      if (!payload.success) expect(failure).toHaveBeenCalledWith('aiAssistantCancelled');
    }
    expect(wa.setInputText).not.toHaveBeenCalled();
  });
});

describe('automatic send mode with synthetic bridge responses', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps the workflow loop and sends only the final valid reply', async () => {
    const host = { getChatMessage: vi.fn().mockResolvedValue([]), sendMessage: vi.fn() };
    const service = MessageService.getInstance().setWAPro(host as any);
    vi.spyOn(SmartReplyButtonsUI.getInstance(), 'getAIAssistantBotInfo').mockResolvedValue(null);
    const workflow = vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe')
      .mockResolvedValue({ code: 0, data: { found: true } } as any);
    const proxy = vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe');
    const response = (data: unknown) => ({ type: 'API_RESPONSE', payload: { success: true, data } });
    proxy.mockResolvedValueOnce(response({ type: 'workflow', workflowId: 'lookup' }))
      .mockResolvedValueOnce(response(reply));
    const run = () => service.processAIAssistantConversation(target, target.body, chat, {}, {
      mode: 'send', useAnimation: false,
    });
    expect(await run()).toBe(reply.replyContent);
    expect(workflow).toHaveBeenCalledExactlyOnceWith('lookup', expect.objectContaining({ automatic: true }));
    expect(proxy.mock.calls[1][0].payload.lastWorkflowResult).toEqual({ found: true });
    expect(host.sendMessage).toHaveBeenCalledExactlyOnceWith(chat, reply.replyContent, {});

    // A Flow that did not send its message is told to the AI.
    workflow.mockResolvedValueOnce({ code: -1, message: 'Waits', data: { campaignId: 'c' } } as any);
    proxy.mockResolvedValueOnce(response({ type: 'workflow', workflowId: 'lookup' })).mockResolvedValueOnce(response(reply));
    await run();
    // The last round, in which it cannot start a Flow again.
    expect(proxy.mock.calls.at(-1)![0].payload).toMatchObject({ round: 5, forceReply: true });
    expect(proxy.mock.calls.at(-1)![0].payload.lastWorkflowResult).toEqual({ error: 'Workflow execution failed', success: false });
    // Also if the AI wants to.
    workflow.mockClear();
    workflow.mockResolvedValue({ code: -1, message: 'Waits', data: null } as any);
    proxy.mockResolvedValueOnce(response({ type: 'workflow', workflowId: 'lookup' })).mockResolvedValueOnce(response({ type: 'workflow', workflowId: 'lookup' }));
    expect(await run()).toBeNull();
    expect(workflow).toHaveBeenCalledOnce();
    workflow.mockClear();
    vi.mocked(host.sendMessage).mockClear();

    for (const invalid of [
      { ...reply, workflowId: 'action' },
      { ...reply, type: 'workflow', workflowId: 'action' },
      { ...reply, replyContent: { message: 'Other', to: ['other'] } },
    ]) {
      proxy.mockResolvedValueOnce(response(invalid));
      expect(await run()).toBeNull();
    }
    expect(host.sendMessage).not.toHaveBeenCalled();
    expect(workflow).not.toHaveBeenCalled();
  });
});
