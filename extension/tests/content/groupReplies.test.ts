import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { AutoReplyService } from '../../content/services/AutoReplyService';
import { MessageService } from '../../content/services/message/MessageService';
import { TranslateService } from '../../content/services/TranslateService';
import { SmartReplyButtonsUI } from '../../content/services/ui/SmartReplyButtonsUI';
import { WAProService } from '../../content/services/WAProService';
import { createWAProProxy } from '../../content/utils/waProProxy';

const wid = (id: string) => ({ _serialized: id, user: id.split('@')[0], server: id.split('@')[1] });
const group = '1@g.us';
const [me, sender] = ['7@lid', '5@lid'];

let service: any;
let page: any;
/** The page script: it runs what the content script asks for and sends the answer back. */
const answerContent = async ({ data }: MessageEvent) => {
  if (data?.type !== 'WA_PLUS_REQUEST') return;
  const { method, args } = data.payload;
  const payload = await Promise.resolve().then(() => page[method](...args)).then(result => ({ result }), error => ({ error: error.message }));
  window.postMessage(structuredClone({ type: 'WA_PLUS_RESPONSE', requestId: data.requestId, payload }), '*');
};
let blocklist: any[];
let contacts: any[];
let isAutoReplyOn: boolean;
let inPanel: Record<string, any>;
let answer: any;
let before: any;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  window.addEventListener('message', answerContent);
  [blocklist, contacts, isAutoReplyOn, inPanel] = [[wid('99@c.us')], [], true, {}];
  vi.stubGlobal('WPP', {
    conn: { isMainReady: () => true, getMyUserId: () => wid('6580001111@c.us'), getMyUserLid: () => wid(me) },
    blocklist: { all: () => blocklist },
    contact: { list: async () => contacts, get: async (id: string) => contacts.find(contact => contact.id._serialized === id) },
    whatsapp: { lidPnCache: { getPhoneNumber: () => undefined, getCurrentLid: () => undefined } },
  });
  vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockImplementation(async ({ payload }: any) =>
    ({ payload: inPanel[payload.contactId] ?? {} }) as any);
  vi.spyOn(AutoReplyService.getInstance(), 'getAIAssistantFallbackKnowledge').mockResolvedValue({ source: null, message: '' } as any);
  service = MessageService.getInstance();
  before = { mainUI: service.mainUI, WAPro: service.WAPro };
  service.groupReplies.clear();
  page = new (WAProService as any)();
  service.WAPro = createWAProProxy();
  service.mainUI = {
    currentUser: { id: '6580001111@c.us' }, sendToIframe: vi.fn(), getAutoReplyEnabled: () => isAutoReplyOn,
    beginAutoReplyProcessing: vi.fn(), endAutoReplyProcessing: vi.fn(),
  };
  answer = vi.spyOn(service, 'processAIAssistantConversation').mockResolvedValue(null);
});
afterEach(() => {
  Object.assign(service, before);
  window.removeEventListener('message', answerContent);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const receive = async (mentions: any[] = [wid(me)], more: object = {}) => {
  // As it arrives over postMessage, and with the state of the group, which nobody can block.
  const message = structuredClone({ id: 'm', type: 'chat', body: 'Hi', isGroupMsg: true, chatId: group, from: sender, mentionedJidList: mentions, ...more });
  await service.handleNewMessage({ type: 'NEW_MESSAGE_EVENT', payload: { message, blocked: false } });
};

it('answers in a group when one of my two IDs is mentioned', async () => {
  await receive();
  await receive([wid('6580001111@c.us')]);
  expect(answer).toHaveBeenCalledTimes(2);
  await receive([]);
  await receive([wid('8@lid')]);
  expect(answer).toHaveBeenCalledTimes(2);
});

it('answers a mention by the phone number when the account has no other ID', async () => {
  (window as any).WPP.conn.getMyUserLid = () => { throw new Error('unavailable'); };
  await receive([wid('6580001111@c.us')]);
  expect(answer).toHaveBeenCalledOnce();
});

it('answers nobody while the automatic reply is off', async () => {
  isAutoReplyOn = false;
  await receive();
  expect(answer).not.toHaveBeenCalled();
  inPanel[group] = { contactData: { aiAssistantEnabled: true } }; // switched on for this group only
  await receive();
  expect(answer).toHaveBeenCalledOnce();
});

it('does not answer a blocked person in a group', async () => {
  blocklist = [wid(sender)];
  await receive();
  blocklist = [wid('5550@c.us')]; // blocked under the phone number
  contacts = [{ id: wid(sender), phoneNumber: wid('5550@c.us') }];
  await receive();
  expect(answer).not.toHaveBeenCalled();
  await receive(undefined, { from: '6@lid' }); // somebody else in the same group
  expect(answer).toHaveBeenCalledOnce();
  expect(answer.mock.calls[0][0].from).toBe('6@lid');
});

it('asks the panel while WhatsApp does not say who is blocked, and stays silent if it does not know either', async () => {
  blocklist = [];
  await receive();
  inPanel[sender] = { contactInfo: { isContactBlocked: true } };
  await receive();
  expect(answer).not.toHaveBeenCalled();
  inPanel[sender] = { contactInfo: { isContactBlocked: false } };
  await receive();
  expect(answer).toHaveBeenCalledOnce();
});

it('answers at most five times in ten minutes per group, also when the messages arrive at once', async () => {
  await Promise.all(Array.from({ length: 8 }, () => receive()));
  expect(answer).toHaveBeenCalledTimes(5);
  await receive(undefined, { chatId: '2@g.us' });
  expect(answer).toHaveBeenCalledTimes(6);
  vi.advanceTimersByTime(10 * 60_000);
  await receive();
  expect(answer).toHaveBeenCalledTimes(7);
});

it('does not take a shown name for a link between two IDs', async () => {
  blocklist = [wid('5550@c.us')];
  contacts = [{ id: wid(sender), formattedPhone: '~Somebody' }];
  await receive();
  expect(answer).toHaveBeenCalledOnce();
});

it('counts the age of a mention from when it came in, not from when forwarding was done', async () => {
  const now = Date.now();
  const message = { id: 'm', type: 'chat', body: 'Hi', isGroupMsg: true, chatId: group, from: sender, mentionedJidList: [wid(me)], timestamp: Math.floor(now / 1000) };
  vi.setSystemTime(now + 6 * 60_000);
  await service.handleNewMessage({ type: 'NEW_MESSAGE_EVENT', payload: { message, blocked: false } }, now);
  expect(answer).toHaveBeenCalledOnce();
});

it('does not answer an old mention that arrives after a lost connection', async () => {
  const seconds = Math.floor(Date.now() / 1000);
  await receive(undefined, { timestamp: seconds - 6 * 60 });
  expect(answer).not.toHaveBeenCalled();
  await receive(undefined, { timestamp: seconds - 60 });
  expect(answer).toHaveBeenCalledOnce();
  await receive([], { isGroupMsg: false, chatId: sender, timestamp: seconds - 6 * 60 });
  expect(answer).toHaveBeenCalledTimes(2);
});

it('does not limit personal chats', async () => {
  for (let i = 0; i < 7; i++) await receive([], { isGroupMsg: false, chatId: sender });
  expect(answer).toHaveBeenCalledTimes(7);
});

it('reads the members of a group without a request for each picture, and says when it cannot', async () => {
  const getProfilePictureUrl = vi.fn();
  const member = (id: string, more = {}) => ({ contact: { id: wid(id), isUser: () => true, isGroup: () => false }, ...more });
  const wpp = (window as any).WPP;
  wpp.contact.getProfilePictureUrl = getProfilePictureUrl;
  wpp.group = { getParticipants: async () => [member(sender, { isAdmin: true }), member('6@c.us')] };
  const members = await page.getGroupParticipants(group);
  expect(members.map(({ id, isAdmin }: any) => [id, isAdmin])).toEqual([[sender, true], ['6@c.us', false]]);
  expect(getProfilePictureUrl).not.toHaveBeenCalled();
  wpp.group.getParticipants = async () => { throw new Error('group not found'); };
  await expect(page.getGroupParticipants(group)).rejects.toThrow('group not found');
});

it('tells the role in each group, and says nothing about a group that is not loaded', async () => {
  const chat = (id: string, groupMetadata?: any, more = {}) => ({ id: { _serialized: id }, groupMetadata, ...more });
  const me = (member: boolean, admin: boolean, owner: boolean, length = 3) =>
    ({ length, iAmMember: () => member, iAmAdmin: () => admin, iAmSuperAdmin: () => owner });
  const chats = [
    chat('1@g.us', { participants: me(true, true, true) }),
    chat('2@g.us', { announce: true, participants: me(true, true, false) }),
    chat('3@g.us', { participants: me(true, false, false) }),
    chat('4@g.us', { participants: me(false, false, false) }),
    chat('5@g.us', { size: 40, participants: me(false, false, false, 0) }),
    chat('6@g.us', undefined, { isReadOnly: true }),
    chat('7@g.us', { isParentGroup: true, participants: me(true, false, false) }),
  ];
  const list = vi.fn(async () => chats);
  (window as any).WPP.chat = { list, get: (id: string) => chats.find(({ id: { _serialized } }) => _serialized === id) };
  const shown = (await page.getGroups()).map(({ role, isMember, memberCount, onlyAdminsSend, isCommunity }: any) =>
    [role, isMember, memberCount, onlyAdminsSend, isCommunity]);
  expect(shown).toEqual([
    ['owner', true, 3, false, false],
    ['admin', true, 3, true, false],
    ['member', true, 3, false, false],
    [undefined, false, 3, false, false],
    [undefined, undefined, 40, false, false],
    [undefined, false, undefined, undefined, false],
    ['member', true, 3, false, true],
  ]);
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ onlyGroups: true, ignoreGroupMetadata: true }));
  expect((await page.getGroups('2@g.us')).map(({ id }: any) => id)).toEqual(['2@g.us']);
  expect(await page.getGroups('9@g.us')).toEqual([]);
});

it('sends a message again without the quote only when WhatsApp refused the quote', async () => {
  const sendTextMessage = vi.fn();
  (window as any).WPP.chat = { sendTextMessage, getMessageById: async () => ({}) };
  const send = async (error: unknown) => {
    sendTextMessage.mockReset().mockRejectedValueOnce(error).mockResolvedValue({ id: 'sent', ack: 1, sendMsgResult: {} });
    await page.sendMessage(group, 'Hi', { quotedMsg: 'm' });
    return sendTextMessage.mock.calls.map(([, , options]) => options.quotedMsg);
  };
  for (const code of ['msg_not_found', 'invalid_quoted_msg', 'quoted_msg_can_not_reply']) {
    expect(await send(Object.assign(new Error('refused'), { code }))).toEqual(['m', undefined]);
  }
  expect(await send(new Error('connection lost'))).toEqual(['m']);
  expect(await send('text')).toEqual(['m']);
});

it('sends once without the quote when the quoted message cannot be looked up', async () => {
  const sendTextMessage = vi.fn().mockResolvedValue({ id: 'sent', ack: 1, sendMsgResult: { messageSendResult: 'OK' } });
  const getMessageById = vi.fn();
  (window as any).WPP.chat = { sendTextMessage, getMessageById };
  getMessageById.mockRejectedValueOnce(new Error('no code')).mockResolvedValueOnce(undefined)
    .mockImplementationOnce(() => { throw Object.assign(new Error('gone'), { code: 'msg_not_found' }); });
  for (const quotedMsgError of ['no code', 'msg_not_found', 'gone']) {
    sendTextMessage.mockClear();
    expect(await page.sendMessage(group, 'Hi', { quotedMsg: 'm', mentionedList: [sender] }))
      .toMatchObject({ messageSendResult: 'OK', quotedMsgFallback: true, quotedMsgError });
    expect(sendTextMessage).toHaveBeenCalledExactlyOnceWith(group, 'Hi', expect.objectContaining({ quotedMsg: undefined, mentionedList: [sender] }));
  }
});

it('does not wait long for the quoted message, and a late one causes no second message', async () => {
  vi.useRealTimers();
  vi.useFakeTimers();
  const sendTextMessage = vi.fn().mockResolvedValue({ id: 'sent', ack: 1, sendMsgResult: { messageSendResult: 'OK' } });
  let found!: (message: object) => void;
  (window as any).WPP.chat = { sendTextMessage, getMessageById: () => new Promise(resolve => { found = resolve; }) };
  const answered = page.sendMessage(group, 'Hi', { quotedMsg: 'm' });
  await vi.advanceTimersByTimeAsync(9_900);
  expect(sendTextMessage).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(await answered).toMatchObject({ messageSendResult: 'OK', quotedMsgFallback: true });
  found({});
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sendTextMessage).toHaveBeenCalledExactlyOnceWith(group, 'Hi', expect.objectContaining({ quotedMsg: undefined }));
});

describe('the reply that is sent', () => {
  const sendTextMessage = vi.fn();
  const now = () => Math.floor(Date.now() / 1000);
  beforeEach(() => {
    answer.mockRestore();
    sendTextMessage.mockReset().mockResolvedValue({ id: 'sent', ack: 1, sendMsgResult: { messageSendResult: 'OK' } });
    (window as any).WPP.chat = { sendTextMessage, getMessageById: async () => ({}) };
    vi.spyOn(TranslateService.getInstance(), 'getFormattedChatContext').mockResolvedValue([]);
    vi.spyOn(SmartReplyButtonsUI.getInstance(), 'getAIAssistantBotInfo').mockResolvedValue(undefined as any);
  });
  const analyzed = (whileThinking = () => {}) => vi.mocked(ApiProxyService.getInstance().sendToIframe).mockImplementation(async ({ type }: any) => {
    if (type !== 'AI_ASSISTANT_ANALYZE') return { payload: {} } as any;
    whileThinking();
    return { payload: { success: true, code: 0, data: { type: 'reply', replyContent: 'Hello @all' } } } as any;
  });

  it('quotes the message and mentions only its sender, whatever the text says', async () => {
    analyzed();
    await receive(undefined, { timestamp: now() });
    await vi.waitFor(() => expect(sendTextMessage).toHaveBeenCalledOnce());
    expect(sendTextMessage).toHaveBeenCalledWith(group, 'Hello @all', { mentionedList: [sender], detectMentioned: false, quotedMsg: 'm' });
  });

  it('does not start a workflow either when the mention has become too old meanwhile', async () => {
    const run = vi.spyOn(service, 'executeAIAssistantWorkflow').mockResolvedValue(null);
    vi.mocked(ApiProxyService.getInstance().sendToIframe).mockImplementation(async ({ type }: any) => {
      if (type !== 'AI_ASSISTANT_ANALYZE') return { payload: {} } as any;
      vi.setSystemTime(Date.now() + 16 * 60_000);
      return { payload: { success: true, code: 0, data: { type: 'workflow', workflowId: 'w' } } } as any;
    });
    await receive(undefined, { timestamp: now() });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(run).not.toHaveBeenCalled();
  });

  it('is not sent when the mention has become too old meanwhile', async () => {
    const send = vi.spyOn(page, 'sendMessage');
    analyzed(() => vi.setSystemTime(Date.now() + 16 * 60_000));
    await receive(undefined, { timestamp: now() });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(send).not.toHaveBeenCalled();
    analyzed(() => vi.setSystemTime(Date.now() + 10 * 60_000));
    await receive(undefined, { timestamp: now() });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  });
});
