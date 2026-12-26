import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../../content/utils/toastUtils';
import { iframeWorkflowService } from '../../content/services/iframeWorkflowService';
import { ModalUtils } from '../../content/utils/modal';
import { ChatMessageObserverUI } from '../../content/services/chatMessage/ChatMessageObserverUI';
import { MessageIdMappingService } from '../../content/services/MessageIdMappingService';
import { WAProService } from '../../content/services/WAProService';
import { ModalManager } from '../../content/services/chatMessage/modal/ModalManager';

afterEach(() => vi.restoreAllMocks());

it('an answer that asks to be sent is only shown for review', async () => {
  const manager = ModalManager.getInstance() as any;
  const send = vi.fn();
  vi.spyOn(manager, 'sendWhatsAppMessage').mockImplementation(send);
  const review = vi.spyOn(manager, 'showEditableModal').mockResolvedValue(null);
  const answer = { type: 'autoSend', data: { to: '222@c.us', message: 'Hi' } };
  await manager.showFunctionResultModal(answer, {} as any, 'm1', '111@c.us');
  expect(send).not.toHaveBeenCalled();
  expect(review).toHaveBeenCalledWith(answer, {}, 'm1', '111@c.us', undefined, undefined);
});

it.each([
  ['sendToIframe response timeout', /^It may|No result arrived in time/],
  ['Invalid workflow graph (step 2): Delay node d requires a positive duration', /: .*2$/],
])('a flow started from a result says what is known: %s', async (message, expected) => {
  const manager = ModalManager.getInstance() as any;
  vi.spyOn(manager, 'collectModalData').mockResolvedValue({ actionType: 'workflow', workflowId: 'w1', content: 'Hi' });
  vi.spyOn(manager, 'loadWorkflows').mockResolvedValue(undefined);
  vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({ code: -1, message } as any);
  const error = vi.spyOn(toast, 'error').mockImplementation(() => undefined as any);
  let execute!: HTMLButtonElement;
  const createRow = manager.createControlRow.bind(manager);
  vi.spyOn(manager, 'createControlRow').mockImplementation((...args: unknown[]) => {
    const row = createRow(...args);
    execute = row.executeButton;
    return row;
  });
  const closed = manager.showEditableModal({ content: 'Hi' }, {} as any, 'm1', '111@c.us');
  await vi.waitFor(() => expect(execute).toBeDefined());
  await Promise.resolve();
  execute.click();
  await closed;
  expect(error).toHaveBeenCalledOnce();
  expect(error.mock.calls[0][0]).toMatch(expected);
});

/** Opens a result, chooses "send" with the original quoted, and answers what WhatsApp says. The page script does the sending. */
const sendResult = async (chat: object) => {
  vi.stubGlobal('WPP', { chat });
  const page = new (WAProService as any)();
  const answerContent = async ({ data }: MessageEvent) => {
    if (data?.type !== 'WA_PLUS_REQUEST') return;
    const result = await page[data.payload.method](...data.payload.args);
    window.postMessage(structuredClone({ type: 'WA_PLUS_RESPONSE', requestId: data.requestId, payload: { result } }), '*');
  };
  window.addEventListener('message', answerContent);
  const manager = ModalManager.getInstance() as any;
  vi.spyOn(manager, 'collectModalData').mockResolvedValue({ actionType: 'message', content: 'My text', quoteOriginal: true });
  vi.spyOn(manager, 'loadWorkflows').mockResolvedValue(undefined);
  const close = vi.spyOn(ModalUtils, 'closeModal');
  const said = (['success', 'warning', 'error'] as const).map(kind => vi.spyOn(toast, kind).mockImplementation(() => undefined as any));
  let execute!: HTMLButtonElement;
  const createRow = manager.createControlRow.bind(manager);
  vi.spyOn(manager, 'createControlRow').mockImplementation((...args: unknown[]) => {
    const row = createRow(...args);
    execute = row.executeButton;
    return row;
  });
  void manager.showEditableModal({ content: 'Hi' }, {} as any, 'm1', '111@c.us');
  await vi.waitFor(() => expect(execute).toBeDefined());
  await Promise.resolve();
  execute.click();
  await vi.waitFor(() => expect(said.flatMap(({ mock }) => mock.calls)).toHaveLength(1));
  window.removeEventListener('message', answerContent);
  vi.unstubAllGlobals();
  return { success: said[0].mock.calls[0]?.[0], warning: said[1].mock.calls[0]?.[0], error: said[2].mock.calls[0]?.[0], closed: close.mock.calls.length > 0, isDisabled: execute.disabled };
};
const taken = { id: 'x', ack: 1, sendMsgResult: { messageSendResult: 'OK' } };

it('a result is sent with the quote', async () => {
  const sendTextMessage = vi.fn().mockResolvedValue(taken);
  expect(await sendResult({ sendTextMessage, getMessageById: async () => ({}) }))
    .toMatchObject({ success: expect.any(String), warning: undefined, closed: true });
  expect(sendTextMessage).toHaveBeenCalledExactlyOnceWith('111@c.us', 'My text', { quotedMsg: 'm1' });
});

it('a result is sent through the page script, and without the quote if the original cannot be found', async () => {
  const sendTextMessage = vi.fn().mockResolvedValue(taken);
  const getMessageById = vi.fn().mockRejectedValue(new Error('an error without a code'));
  expect(await sendResult({ sendTextMessage, getMessageById }))
    .toMatchObject({ success: undefined, warning: expect.stringMatching(/without quoting/), closed: true });
  expect(sendTextMessage).toHaveBeenCalledExactlyOnceWith('111@c.us', 'My text', expect.objectContaining({ quotedMsg: undefined }));
});

it.each([
  ['an invalid recipient', () => Promise.reject(Object.assign(new Error('Invalid recipient'), { code: 'invalid_wid' })), /Invalid recipient/],
  ['an error without a code', () => Promise.reject(new Error('an error without a code')), /not clear/],
  ['an expired result', async () => ({ ...taken, sendMsgResult: { messageSendResult: 'ERROR_EXPIRED' } }), /not clear/],
  ['an unknown error', async () => ({ ...taken, sendMsgResult: { messageSendResult: 'ERROR_UNKNOWN' } }), /not clear/],
  ['nothing', async () => undefined, /not clear/],
  ['no result', async () => ({ ...taken, sendMsgResult: {} }), /not clear/],
  ['a lost connection', async () => ({ ...taken, sendMsgResult: { messageSendResult: 'ERROR_NETWORK' } }), /not clear/],
])('a result that was not sent is not called sent, and the text stays: %s', async (_name, send, expected) => {
  const sendTextMessage = vi.fn(send as any);
  const shown = await sendResult({ sendTextMessage, getMessageById: async () => ({}) });
  expect(shown).toEqual({ success: undefined, warning: undefined, error: expect.stringMatching(expected), closed: false, isDisabled: false });
  expect(sendTextMessage).toHaveBeenCalledOnce();
});

describe('two result windows at once', () => {
  let manager: any;
  let before: any;
  const send = vi.fn();
  const who: Record<string, { name: string; phone: string }> = {
    '1@c.us': { name: 'Ana', phone: '+1' }, '2@c.us': { name: 'Ben', phone: '+2' }, '3@c.us': { name: '+65 8000-1111', phone: '+6580001111' },
    '7@lid': { name: 'Cleo', phone: '' }, '8@lid': { name: '', phone: '' }, '9@g.us': { name: 'Shop group', phone: '' },
  };
  beforeEach(() => {
    document.body.replaceChildren();
    manager = ModalManager.getInstance();
    before = manager.waPro;
    send.mockReset().mockResolvedValue({ messageSendResult: 'OK' });
    manager.waPro = { sendMessage: send, getRecipient: async (id: string) => who[id] };
    vi.spyOn(manager, 'loadWorkflows').mockResolvedValue(undefined);
    vi.spyOn(toast, 'success').mockImplementation(() => undefined as any);
  });
  afterEach(() => { manager.waPro = before; });

  const open = (data: any, chatId: string) => {
    void manager.showFunctionResultModal(data, {} as any, 'm', chatId);
    const shown = document.body.lastElementChild as HTMLElement;
    return { shown, execute: () => shown.querySelector<HTMLButtonElement>('.wa-send-btn')!.click() };
  };

  it('each sends its own text to its own customer, and says to whom', async () => {
    const [first, second] = [open('For Ana', '1@c.us'), open('For Ben', '2@c.us')];
    await vi.waitFor(() => expect(second.shown.querySelector('.wa-plus-result-recipient')!.textContent).toBe('Send to: Ben · +2'));
    expect(first.shown.querySelector('.wa-plus-result-recipient')!.textContent).toBe('Send to: Ana · +1');
    second.shown.querySelector('textarea')!.value = 'Changed for Ben';
    second.shown.querySelector<HTMLElement>('label span')!.click(); // no quote, in this window only
    second.execute();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send).toHaveBeenLastCalledWith('2@c.us', 'Changed for Ben');
    first.execute();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith('1@c.us', 'For Ana', { quotedMsg: 'm' });
  });

  it('each sends its own table and calculates its own sums', async () => {
    const table = (item: string) => ({
      type: 'table', keys: ['item', 'quantity', 'unit_price', 'amount'], names: ['Item', 'Quantity', 'Price', 'Amount'],
      items: [[item, '1', '10', '10']], extra: { amount: '10', customer: item },
    });
    const [first, second] = [open(table('Bag'), '1@c.us'), open(table('Hat'), '2@c.us')];
    const quantity = second.shown.querySelector<HTMLInputElement>('[data-key="quantity"]')!;
    quantity.value = '3';
    quantity.dispatchEvent(new Event('input'));
    second.execute();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0][1]).toMatch(/Hat[^]*30/);
    expect(send.mock.calls[0][1]).not.toMatch(/Bag/);
    first.execute();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][1]).toMatch(/Bag/);
    expect(send.mock.calls[1][1]).not.toMatch(/Hat|30/);
  });

  it('an empty result is not sent, and its hint is no text, but what the person writes is sent', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => undefined as any);
    for (const empty of [{ data: '' }, '']) {
      error.mockClear();
      send.mockClear();
      const { shown, execute } = open(empty, '1@c.us');
      const textarea = shown.querySelector('textarea')!;
      expect(textarea.value).toBe('');
      for (const text of ['', ' \n ']) {
        textarea.value = text;
        execute();
      }
      await vi.waitFor(() => expect(error).toHaveBeenCalled());
      expect(send).not.toHaveBeenCalled();
      const button = shown.querySelector<HTMLButtonElement>('.wa-send-btn')!;
      await vi.waitFor(() => expect(button.disabled).toBe(false));
      textarea.value = 'My own words';
      execute();
      await vi.waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith('1@c.us', 'My own words', { quotedMsg: 'm' }));
    }
  });

  it('empty fields and empty table rows are left out, and nothing at all is not sent', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => undefined as any);
    open({ price: '5', colour: '' }, '1@c.us').execute();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0][1]).toMatch(/price: 5/i);
    expect(send.mock.calls[0][1]).not.toMatch(/colour/i);
    const table = (items: string[][]) => ({ type: 'table', keys: ['item', 'size'], names: ['Item', 'Size'], items });
    open(table([['', ''], ['Bag', ' ']]), '1@c.us').execute();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][1]).toBe('📦 *Content 1*\n  • Item: Bag');
    open(table([['', '']]), '1@c.us').execute();
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['3@c.us', 'Send to: +6580001111'], ['7@lid', 'Send to: Cleo'], ['8@lid', 'Send to: Customer without a visible number'], ['9@g.us', 'Send to: Shop group'],
    ['10@g.us', 'Send to: Group (name not loaded yet)'],
  ])('names the recipient without a raw ID: %s', async (chatId, expected) => {
    const line = open('Text', chatId).shown.querySelector('.wa-plus-result-recipient')!;
    expect(line.textContent).not.toMatch(/@|[789]$/);
    await vi.waitFor(() => expect(line.textContent).toBe(expected));
  });

  it('asks before it sends again what may have been sent', async () => {
    vi.spyOn(toast, 'error').mockImplementation(() => undefined as any);
    const ask = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal('confirm', ask);
    send.mockResolvedValueOnce({ messageSendResult: 'ERROR_UNKNOWN' });
    const { shown, execute } = open('Text', '1@c.us');
    const button = shown.querySelector<HTMLButtonElement>('.wa-send-btn')!;
    const click = async () => { execute(); await vi.waitFor(() => expect(button.disabled).toBe(false)); };
    await click();
    expect(ask).not.toHaveBeenCalled();
    await click();
    expect(ask).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    execute();
    await vi.waitFor(() => expect(shown.isConnected).toBe(false));
    expect(send).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('a message is above the window, also one that was there before', () => {
    // jsdom does not keep these styles. The click on the cross itself is in packagedExtension.playwright.mjs.
    const layer = (file: string) => Number(/z-index: (\d+);/.exec(readFileSync(`content/utils/${file}.ts`, 'utf8'))![1]);
    expect(layer('modal')).toBeGreaterThan(2_000_000_000);
    expect(layer('toastUtils')).toBeGreaterThan(layer('modal'));
  });
});

describe('the customer opens another chat while a function runs', () => {
  it.each([['a new result', false], ['a saved result', true]])('%s belongs to the chat of the message', async (_name, isSaved) => {
    const ui = ChatMessageObserverUI.getInstance() as any;
    const show = vi.spyOn(ui.modalManager, 'showFunctionResultModal').mockResolvedValue(null);
    vi.spyOn(MessageIdMappingService.getInstance(), 'preloadForChat').mockResolvedValue(undefined);
    let found!: (message: unknown) => void;
    const wa = { getActiveChatId: async () => '1@c.us', getMessageById: () => new Promise(resolve => { found = resolve; }) };
    const run = vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({ code: 0, data: { price: '5' } } as any);
    vi.spyOn(ui.cacheService, 'getCachedFunctionResult').mockReturnValue(isSaved ? { data: { price: '5' } } : null);
    ui.setCurrentChatId('1@c.us', wa);
    const done = ui.handleFunctionClick({ id: 'f', name: 'Price' }, document.createElement('button'), 'false_1@c.us_A', 'How much?', document.createElement('div'));
    await vi.waitFor(() => expect(found).toBeDefined());
    ui.setCurrentChatId('2@c.us', wa);
    found(null);
    await done;
    expect(show).toHaveBeenCalledOnce();
    expect(show.mock.calls[0][3]).toBe('1@c.us');
    expect((show.mock.calls[0][1] as any).chatId).toBe('1@c.us');
    if (!isSaved) expect(run.mock.calls[0][1].chatId).toBe('1@c.us');
    ui.setCurrentChatId(undefined);
  });
});

describe('a function is only started for the chat of its message', () => {
  const click = async (ui: any, messageId: string) => ui.handleFunctionClick(
    { id: 'f', name: 'Price' }, document.createElement('button'), messageId, 'How much?', document.createElement('div'));
  it.each([
    // known chat, ID of the message, resolved ID, open at the click, linked by WhatsApp, started
    ['the same chat', '1@c.us', 'false_1@c.us_A', '', '2@c.us', false, true],
    ['another number', '1@c.us', 'false_2@c.us_B', '', '1@c.us', false, false],
    ['another group', '1@g.us', 'false_2@g.us_B_5@lid', '', '1@g.us', false, false],
    ['a group message while a person is open', '1@c.us', 'false_2@g.us_B_7@lid', '', '1@c.us', false, false],
    ['a message of a person while a group is open', '2@g.us', 'false_7@lid_B', '', '2@g.us', false, false],
    ['the other ID of the same person', '1@c.us', 'false_7@lid_A', '', null, true, true],
    ['the other ID, not linked, but the chat is open', '1@c.us', 'false_7@lid_A', '', '1@c.us', false, true],
    ['the ID of somebody else, not linked', '1@c.us', 'false_7@lid_B', '', '7@lid', false, false],
    ['a short ID of the same chat', '1@c.us', 'A', 'false_1@c.us_A', '2@c.us', false, true],
    ['a short ID of another chat', '1@c.us', 'B', 'false_2@c.us_B', '1@c.us', false, false],
    ['a short ID that is not found, in the open chat', '1@c.us', 'A', 'A', '1@c.us', false, true],
    ['a short ID that is not found, another chat is open', '1@c.us', 'B', 'B', '2@c.us', false, false],
    ['no chat is known yet', undefined, 'false_2@c.us_B', '', '2@c.us', false, false],
  ])('%s', async (_name, chatId, messageId, resolved, open, isLinked, isStarted) => {
    const ui = ChatMessageObserverUI.getInstance() as any;
    vi.spyOn(MessageIdMappingService.getInstance(), 'preloadForChat').mockResolvedValue(undefined);
    vi.spyOn(MessageIdMappingService.getInstance(), 'resolve').mockResolvedValue(resolved || messageId);
    const run = vi.spyOn(ui, 'handleDefaultFunction').mockResolvedValue(undefined);
    const warn = vi.spyOn(toast, 'warning').mockImplementation(() => undefined as any);
    ui.setCurrentChatId(chatId, { getActiveChatId: async () => open, isSamePerson: async () => isLinked });
    expect(await click(ui, messageId)).toBe(isStarted);
    expect(run).toHaveBeenCalledTimes(isStarted ? 1 : 0);
    expect(warn.mock.calls).toEqual(isStarted ? [] : [[expect.stringMatching(/chat has just changed/)]]);
    ui.setCurrentChatId(undefined);
  });

  it.each([[false, 'stays'], [true, 'goes away']])('run again (allowed: %s): the saved result %s', async (isAllowed, _what) => {
    const ui = ChatMessageObserverUI.getInstance() as any;
    vi.spyOn(MessageIdMappingService.getInstance(), 'preloadForChat').mockResolvedValue(undefined);
    const show = vi.spyOn(ui.modalManager, 'showFunctionResultModal').mockResolvedValue(null);
    vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({ code: 0, data: { price: '6' } } as any);
    vi.spyOn(toast, 'warning').mockImplementation(() => undefined as any);
    const success = vi.spyOn(ui.executionTipManager, 'updateToSuccess').mockResolvedValue(undefined);
    let open = '1@c.us';
    ui.setCurrentChatId('1@c.us', { getActiveChatId: async () => open, isSamePerson: async () => false, getMessageById: async () => null });
    const row = document.createElement('div');
    row.innerHTML = '<div class="wa-plus-message-functions"><button class="wa-plus-function-more"></button></div>';
    const key = ui.generateFunctionCacheKey('f', 'false_7@lid_A', 'How much?');
    ui.cacheService.cacheFunctionResult(key, { price: '5' });
    await ui.handleFunctionClick({ id: 'f', name: 'Price' }, document.createElement('button'), 'false_7@lid_A', 'How much?', row);
    if (!isAllowed) open = '2@c.us';
    expect(await (show.mock.calls[0][5] as any).clearCacheAndReexecute()).toBe(isAllowed);
    expect(success).toHaveBeenCalledTimes(isAllowed ? 1 : 0);
    expect(show).toHaveBeenCalledTimes(isAllowed ? 2 : 1);
    expect(ui.cacheService.getCachedFunctionResult(key)?.data).toEqual({ price: isAllowed ? '6' : '5' });
    ui.cacheService.deleteCachedFunctionResult(key);
    ui.setCurrentChatId(undefined);
  });

  it('a refused "run again" leaves the window open', async () => {
    const manager = ModalManager.getInstance() as any;
    const close = vi.spyOn(ModalUtils, 'closeModal').mockImplementation(() => {});
    const content = document.createElement('div');
    manager.addCacheIndicator(content, { cacheKey: 'k', clearCacheAndReexecute: async () => false }, document.createElement('div'));
    const badge = content.firstElementChild as HTMLElement;
    const before = badge.textContent!.replace(/\s+/g, '');
    badge.click();
    await vi.waitFor(() => expect(badge.style.cursor).toBe('pointer'));
    expect(badge.textContent!.replace(/\s+/g, '')).toBe(before);
    expect(close).not.toHaveBeenCalled();
  });

  it('the page knows by the links of WhatsApp who is the same person, and the number of a recipient', async () => {
    const wid = (id: string) => ({ _serialized: id });
    const contacts: Record<string, object> = { '7@lid': { id: wid('7@lid'), phoneNumber: wid('1@c.us') }, '8@lid': { id: wid('8@lid') } };
    vi.stubGlobal('WPP', {
      contact: { get: async (id: string) => contacts[id] },
      chat: { get: (id: string) => ({ '7@lid': { formattedTitle: 'Ana' }, '9@g.us': { formattedTitle: 'Shop group' } })[id] },
    });
    const page = new (WAProService as any)();
    expect(await page.isSamePerson('7@lid', '1@c.us')).toBe(true);
    expect(await page.isSamePerson('1@c.us', '7@lid')).toBe(true);
    expect(await page.isSamePerson('8@lid', '1@c.us')).toBe(false);
    expect(await page.getRecipient('7@lid')).toEqual({ name: 'Ana', phone: '+1' });
    expect(await page.getRecipient('8@lid')).toEqual({ name: '', phone: '' });
    expect(await page.getRecipient('9@g.us')).toEqual({ name: 'Shop group', phone: '' });
    vi.unstubAllGlobals();
  });
});
