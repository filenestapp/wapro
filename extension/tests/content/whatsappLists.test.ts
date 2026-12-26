import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { EventListener } from '../../content/listener/EventListener';
import { WAInjectService } from '../../content/services/WAInjectService';
import { createWAProProxy } from '../../content/utils/waProProxy';
import { WAProService } from '../../content/services/WAProService';
import { changeList, createList, deleteList, readLists, renameList, watchLists } from '../../content/services/whatsappLists';

const wid = (id: string) => ({ _serialized: id, toString: () => id });
const items = (...ids: string[]) => ({ _models: ids.map(id => ({ parentType: 'Chat', parentId: wid(id) })) });
const store = (models: any[]) => ({ getModelsArray: () => models, get: (id: string) => models.find(model => String(model.id) === id) });
let labels: any[];
let api: Record<string, ReturnType<typeof vi.fn>>;
let contacts: any[];
let canEdit: () => boolean;
let chatRemoved: ((chat: any) => void) | undefined;
const events = new Map<string, (data?: any) => any>();

const stub = (chats = ['a@c.us', 'b@lid', 'c@c.us']) => vi.stubGlobal('WPP', {
  lists: api,
  labels: { editLabel: api.editLabel },
  contact: { list: async () => contacts },
  conn: { getMyUserId: () => wid('me@c.us'), isMainReady: () => true },
  ev: { on: (name: string, handler: any) => events.set(name, handler) },
  whatsapp: { ChatStore: { ...store(chats.map(id => ({ id: wid(id) }))), on: (name: string, handler: any) => { if (name === 'remove') chatRemoved = handler; } }, LabelStore: store(labels), functions: { labelsEditingEnabled: () => canEdit() } },
});

beforeEach(() => {
  vi.useFakeTimers();
  events.clear();
  contacts = [];
  canEdit = () => true;
  labels = [
    { id: '1', name: ' VIP ', type: 5, labelItemCollection: items('a@c.us', 'a@c.us', 'gone@c.us') },
    { id: 2, name: 'New order', type: 4, labelItemCollection: items('b@lid') },
    { id: '3', name: 'Paid', type: 4, labelItemCollection: items() },
    { id: '4', name: 'Unread', type: 1, labelItemCollection: items('a@c.us') },
    { id: '5', name: 'Deleted', type: 5, isActive: false, labelItemCollection: items('a@c.us') },
    { id: '6', name: 'Empty', type: 5 },
  ];
  const change = (edit: (models: any[], ids: string[]) => any[]) => vi.fn(async (id: string, ids: string[]) => {
    const { labelItemCollection } = labels.find(label => label.id === id);
    labelItemCollection._models = edit(labelItemCollection._models, ids);
  });
  api = {
    list: vi.fn(() => [{ id: '1', hexColor: '#ff0000' }]),
    addChats: change((models, ids) => [...models, ...items(...ids)._models]),
    removeChats: change((models, ids) => models.filter(item => !ids.includes(String(item.parentId)))),
    create: vi.fn(async (name: string) => {
      labels.push({ id: '9', name, type: 5, labelItemCollection: items() });
      return 9;
    }),
    rename: vi.fn(async (id: string, name: string) => { labels.find(label => label.id === id).name = name; }),
    remove: vi.fn(async (id: string) => { labels.splice(labels.findIndex(label => label.id === id), 1); }),
    editLabel: vi.fn(),
    getColorPalette: vi.fn(() => ['#ff0000', '#00ff00', '#0000ff']),
  };
  stub();
});
afterEach(() => { (window as any).waProLists?.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('reads the labels that a person made or uses, with the chats that are here', () => {
  expect(readLists()).toEqual({
    readAt: Date.now(),
    revision: expect.any(String),
    removedChats: {},
    page: expect.any(String),
    isEditable: true,
    hasLabels: true,
    chatIds: ['a@c.us', 'b@lid', 'c@c.us'],
    lists: [
      { id: '1', name: 'VIP', colorHex: '#ff0000', chats: ['a@c.us'], storedChats: ['a@c.us', 'gone@c.us'], isPreset: false },
      { id: '2', name: 'New order', colorHex: undefined, chats: ['b@lid'], storedChats: ['b@lid'], isPreset: true },
      { id: '3', name: 'Paid', colorHex: undefined, chats: [], storedChats: [], isPreset: true },
      { id: '6', name: 'Empty', unreadable: true, colorHex: undefined, chats: [], isPreset: false },
    ],
  });
});

it('knows nothing before the chats are loaded', async () => {
  stub([]);
  expect(readLists()).toBeNull();
  stub();
  const service = new (WAProService as any)();
  expect(await service.getLists('me@c.us')).toBeNull();
  vi.advanceTimersByTime(31_000);
  expect((await service.getLists('me@c.us')).lists).toHaveLength(4);
});

it('says which other ID the person of a chat has, if there is only one', async () => {
  const person = (id: string, phoneNumber?: string) => ({ id: wid(id), phoneNumber: phoneNumber && wid(phoneNumber) });
  contacts = [person('b@lid', 'b@c.us'), person('x@lid', 'a@c.us'), person('y@lid', 'a@c.us'), person('nochat@lid', 'nochat@c.us')];
  const service = new (WAProService as any)();
  vi.spyOn(service, 'isReadyFor').mockReturnValue(true);
  expect((await service.getLists('me@c.us')).linked).toEqual({ 'b@lid': 'b@c.us', 'b@c.us': 'b@lid' });
});

it('says that labels cannot be changed on this account', () => {
  canEdit = () => false;
  expect(readLists()!.isEditable).toBe(false);
  canEdit = () => { throw new Error('gone'); };
  expect(readLists()!.isEditable).toBe(false);
});

it('changes only chats that exist, and tells which ones are as wanted', async () => {
  expect(await changeList('1', ['c@c.us', 'nobody@c.us'], ['a@c.us'])).toEqual({ changed: ['c@c.us', 'a@c.us'] });
  expect(api.addChats).toHaveBeenCalledWith('1', ['c@c.us']);
  expect(await changeList('1', ['nobody@c.us'], [])).toEqual({ changed: [] });
  expect(api.addChats).toHaveBeenCalledOnce();
  // WhatsApp says yes and does nothing.
  api.addChats.mockImplementation(async () => {});
  const answer = changeList('1', ['b@lid'], []);
  await vi.advanceTimersByTimeAsync(3100);
  expect(await answer).toEqual({ changed: [], unknown: true });
});

it('makes a list with the closest colour, and gives refusals back as a code', async () => {
  expect(await createList('Lead', '#22ee11')).toEqual({ id: '9' });
  expect(api.create).toHaveBeenCalledWith('Lead', [], '#00ff00');
  labels.pop();
  api.create.mockRejectedValue(Object.assign(new Error('No'), { code: 'list_limit' }));
  expect(await createList('Lead')).toEqual({ error: 'list_limit' });
  api.rename.mockImplementation(async (id: string, name: string) => { labels[0].name = name; });
  expect(await renameList('1', ' Gold')).toEqual({});
  // It says yes and does nothing.
  api.rename.mockImplementation(async () => {});
  const answer = renameList('1', 'Silver');
  await vi.advanceTimersByTimeAsync(3100);
  expect(await answer).toEqual({ error: 'not_renamed' });
  api.rename.mockRejectedValue(Object.assign(new Error('No'), { code: 'failed' }));
  expect(await renameList('1', 'Gold')).toEqual({ error: 'failed' });
  await deleteList('77');
  expect(api.remove).not.toHaveBeenCalled();
  await deleteList('1');
  expect(api.remove).toHaveBeenCalledWith('1');
});

it('sends the new name and colour of a label, and reports what changes in WhatsApp', async () => {
  const service = new (WAProService as any)();
  await service.editLabel('1', 'Gold', '#00ff00');
  expect(api.editLabel).toHaveBeenCalledWith('1', { name: 'Gold', labelColor: '#00ff00' });
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  service.isWAReady = true;
  service.initializeEventListeners();
  const heard = events.get('chat.update_label');
  expect(heard).toBeTypeOf('function');
  chatRemoved!({ id: wid('c@c.us') });
  expect(readLists()!.removedChats).toEqual({ 'c@c.us': Date.now() });
  heard!({ chat: { id: wid('a@c.us') }, ids: [1], labels: [], type: 'remove' });
  expect(post).toHaveBeenCalledWith(expect.objectContaining({
    type: 'UPDATE_LABEL_EVENT',
    payload: { chatId: 'a@c.us', labelIds: ['1'], type: 'remove', number: 'me@c.us', page: expect.any(String) },
  }), '*');
});

it.each(['WPP', 'lists', 'LabelStore'])('refuses all four writes without %s', async missing => {
  if (missing === 'WPP') vi.stubGlobal('WPP', undefined);
  if (missing === 'lists') delete window.WPP!.lists;
  if (missing === 'LabelStore') delete window.WPP!.whatsapp!.LabelStore;
  for (const answer of await Promise.all([
    changeList('1', ['b@lid'], ['a@c.us']), createList('Lead'), renameList('1', 'Lead'), deleteList('1'),
  ])) expect(answer).toEqual({ error: 'failed' });
  expect(api.create).not.toHaveBeenCalled();
  expect(api.rename).not.toHaveBeenCalled();
  expect(api.addChats).not.toHaveBeenCalled();
  expect(api.remove).not.toHaveBeenCalled();
});

it('waits for creation and deletion to be visible and never confirms a removal from a missing list', async () => {
  api.create.mockResolvedValueOnce('missing');
  api.remove.mockResolvedValueOnce(undefined);
  api.removeChats.mockImplementationOnce(async () => { labels.splice(1, 1); });
  const answers = Promise.all([createList('Lead'), deleteList('1'), changeList('2', [], ['b@lid'])]);
  await vi.advanceTimersByTimeAsync(3100);
  expect(await answers).toEqual([{ unknown: true }, { unknown: true }, { changed: [], unknown: true }]);
});

it('routes each list request through the page proxy with its arguments and answer', async () => {
  vi.useRealTimers();
  const service = new WAProService();
  const allowed = vi.spyOn(service, 'getMethod');
  vi.spyOn(WAInjectService, 'getInstance').mockReturnValue({ getWAPro: () => service, setReadyCallback: vi.fn() } as any);
  const previous = new AbortController();
  (window as any).waProRequests = previous;
  await import('../../content/wa-inject');
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'WA_PLUS_INIT_REQUEST' } }));
  vi.resetModules();
  await import('../../content/wa-inject');
  const host = { sendToIframe: vi.fn() };
  const listener = new EventListener(host as any, createWAProProxy(), {}) as any;
  const request = async (apiType: string, payload: object, expected: object) => {
    await listener.handleWARequest({ requestId: apiType, payload: { apiType, expectedNumber: 'me@c.us', ...payload } });
    expect(host.sendToIframe).toHaveBeenLastCalledWith({ type: 'WA_RESPONSE', requestId: apiType, payload: expected });
  };
  try {
    await request('CREATE_LIST', { name: 'Lead', color: '#00ee00' }, { id: '9' });
    await request('CHANGE_LIST', { listId: '1', add: ['b@lid'], remove: ['a@c.us'] }, { changed: ['b@lid', 'a@c.us'] });
    await request('RENAME_LIST', { listId: '9', name: 'Gold' }, {});
    await request('DELETE_LIST', { listId: '9' }, {});
    api.create.mockRejectedValueOnce({ code: 'list_limit' });
    await request('CREATE_LIST', { name: 'Lead' }, { error: 'list_limit' });
    expect(allowed.mock.calls.flat()).toEqual(['createList', 'changeList', 'renameList', 'deleteList', 'createList']);
    expect(api.create).toHaveBeenCalledWith('Lead', [], '#00ff00');
    expect(api.addChats).toHaveBeenCalledExactlyOnceWith('1', ['b@lid']);
    expect(api.removeChats).toHaveBeenCalledExactlyOnceWith('1', ['a@c.us']);
    expect(api.rename).toHaveBeenCalledExactlyOnceWith('9', 'Gold');
    expect(api.remove).toHaveBeenCalledExactlyOnceWith('9');
    expect(previous.signal.aborted).toBe(true);
  } finally {
    (window as any).waProRequests?.abort();
  }
});

it('watches each store, label and item collection once and follows replacements', async () => {
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const wpp = window.WPP! as any;
  const emitter = (model: object) => Object.assign(new EventEmitter(), model);
  const label = () => emitter({ type: 5, labelItemCollection: emitter(items()) });
  const original = labels[0] = label();
  const filter = labels[3] = Object.assign(label(), { type: 1 });
  const store = wpp.whatsapp.LabelStore = emitter(wpp.whatsapp.LabelStore);
  const chats = wpp.whatsapp.ChatStore = new EventEmitter();
  const ev = wpp.ev = new EventEmitter();
  watchLists();
  store.emit('change');
  watchLists();
  await Promise.resolve();
  expect(post).not.toHaveBeenCalled();
  const signal = async (source: EventEmitter, name: string, arg?: any) => {
    post.mockClear();
    expect(source.listenerCount(name)).toBe(1);
    source.emit(name, arg);
    await Promise.resolve();
    expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'LISTS_CHANGED' }), '*');
  };
  expect(filter.eventNames()).toEqual([]);
  expect(filter.labelItemCollection.eventNames()).toEqual([]);
  store.emit('change', filter);
  await Promise.resolve();
  ev.emit('conn.backend_event', 'other');
  expect(post).not.toHaveBeenCalled();
  await signal(ev, 'conn.backend_event', 'app_state_sync_completed');
  await signal(chats, 'change:labels');
  await signal(original.labelItemCollection, 'remove');
  const next = label();
  labels.push(next);
  await signal(store, 'add', next);
  await signal(next.labelItemCollection, 'add');
  const old = next.labelItemCollection;
  next.labelItemCollection = emitter(items());
  await signal(next, 'change');
  expect(old.eventNames()).toEqual([]);
  await signal(next.labelItemCollection, 'reset');
  labels.pop();
  await signal(store, 'remove', next);
  expect(next.eventNames()).toEqual([]);
  expect(next.labelItemCollection.eventNames()).toEqual([]);
  wpp.whatsapp.LabelStore = emitter({ getModelsArray: () => [], get: () => undefined });
  readLists();
  expect(original.eventNames()).toEqual([]);
  expect(store.eventNames()).toEqual([]);
  await signal(wpp.whatsapp.LabelStore, 'reset');
  post.mockClear();
  window.dispatchEvent(new Event('focus'));
  expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'LISTS_FOCUS' }), '*');
});

it('passes list notifications and a change of chat to the panel', async () => {
  const host = { sendToIframe: vi.fn() };
  const listener = new EventListener(host as any, {} as any, { id: 'me@c.us' });
  const added = vi.spyOn(window, 'addEventListener');
  listener.init();
  const handler = added.mock.calls.find(([name]) => name === 'message')![1] as any;
  const emit = (type: string, chatId?: string) => handler(new MessageEvent('message', { data: { type, payload: { chatId } } }));
  try {
    const update = { type: 'UPDATE_LABEL_EVENT', payload: { number: 'me@c.us', chatId: 'a@c.us', labelIds: ['1'], type: 'remove' } };
    await handler(new MessageEvent('message', { data: update }));
    expect(host.sendToIframe).toHaveBeenLastCalledWith(update);
    await handler(new MessageEvent('message', { data: { ...update, payload: { ...update.payload, number: 'other@c.us' } } }));
    expect(host.sendToIframe).toHaveBeenLastCalledWith({ type: 'LISTS_CHANGED' });
    host.sendToIframe.mockClear();
    await emit('LISTS_CHANGED');
    await emit('LISTS_FOCUS');
    await emit('ACTIVE_CHAT_CHANGED', 'a@c.us');
    await emit('ACTIVE_CHAT_CHANGED', 'a@c.us');
    await emit('ACTIVE_CHAT_CHANGED', 'b@lid');
    await emit('GOTO_EMPTY_CHAT');
    await emit('ACTIVE_CHAT_CHANGED', 'b@lid');
    const signals = host.sendToIframe.mock.calls.map(([message]) => message.type).filter(type => type.startsWith('LISTS_'));
    expect(signals).toEqual(['LISTS_CHANGED', 'LISTS_FOCUS', 'LISTS_FOCUS', 'LISTS_FOCUS', 'LISTS_FOCUS']);
  } finally {
    window.removeEventListener('message', handler);
    delete (window as any).__waPlusEventListenerInitialized;
  }
});

it('skips inactive and unreadable labels and distinguishes them from an empty collection', async () => {
  labels[1].labelItemCollection.isLoaded = false;
  expect(readLists()!.lists.filter(label => label.unreadable).map(label => label.id)).toEqual(['2', '6']);
  expect(await changeList('5', ['a@c.us'])).toEqual({ error: 'failed' });
  expect(await changeList('6', ['a@c.us'])).toEqual({ error: 'failed' });
  expect(api.addChats).not.toHaveBeenCalled();
  expect(await deleteList('5')).toMatchObject({ unknown: true });
  expect(api.remove).not.toHaveBeenCalled();
});

it('does not confirm a change against another store or after the chat disappears', async () => {
  api.addChats.mockImplementationOnce(async () => {
    labels[0].labelItemCollection = items('c@c.us');
    window.WPP!.whatsapp!.LabelStore = store(labels);
  });
  expect(await changeList('1', ['c@c.us'])).toEqual({ unknown: true });
  api.removeChats.mockImplementationOnce(async () => { window.WPP!.whatsapp!.ChatStore = store([]); });
  const answer = changeList('1', [], ['c@c.us']);
  await vi.advanceTimersByTimeAsync(3100);
  expect(await answer).toEqual({ changed: [], unknown: true });
});

it.each(['inactive', 'wrong name'])('keeps creation unconfirmed for a label with %s', async kind => {
  api.create.mockResolvedValueOnce(kind === 'inactive' ? '5' : '1');
  const answer = createList('Deleted');
  await vi.advanceTimersByTimeAsync(3100);
  expect(await answer).toMatchObject({ unknown: true });
});

it('matches composed and decomposed names on creation and rename', async () => {
  api.create.mockImplementationOnce(async () => { labels.push({ id: '9', name: 'Cafe\u0301' }); return 9; });
  const create = createList('Café');
  await vi.advanceTimersByTimeAsync(3100);
  expect(await create).toEqual({ id: '9' });
  api.rename.mockImplementationOnce(async () => { labels[0].name = 'Cafe\u0301'; });
  const rename = renameList('1', 'Café');
  await vi.advanceTimersByTimeAsync(3100);
  expect(await rename).toEqual({});
});

it('avoids reading chats and contacts or sending them again for unchanged labels', async () => {
  const service = new WAProService();
  vi.spyOn(service as any, 'isReadyFor').mockReturnValue(true);
  const contacts = vi.spyOn(window.WPP!.contact, 'list');
  const chats = vi.spyOn(window.WPP!.whatsapp!.ChatStore, 'getModelsArray');
  const first = await service.getLists('me@c.us') as any;
  expect(first.revision).toBeTruthy();
  expect(await service.getLists('me@c.us', first.revision)).toEqual({ unchanged: true });
  expect(contacts).toHaveBeenCalledOnce();
  expect(chats).toHaveBeenCalledOnce();
  labels[0].labelItemCollection = items('c@c.us');
  expect(await service.getLists('me@c.us', first.revision)).toHaveProperty('linked');
  expect(contacts).toHaveBeenCalledTimes(2);
});

it('checks the WhatsApp number before reading or writing and after an await', async () => {
  const service = new WAProService();
  vi.spyOn(service as any, 'isReadyFor').mockReturnValue(true);
  const conn = window.WPP!.conn;
  for (const current of [undefined, wid('other@c.us')]) {
    conn.getMyUserId = () => current as any;
    expect(await service.getLists('me@c.us')).toBeNull();
    expect(await service.createList('Leads', undefined, 'me@c.us')).toHaveProperty('error');
    expect(await service.changeList('1', ['c@c.us'], [], 'me@c.us')).toHaveProperty('error');
    expect(await service.renameList('1', 'Leads', 'me@c.us')).toHaveProperty('error');
    expect(await service.deleteList('1', 'me@c.us')).toHaveProperty('error');
  }
  for (const method of ['list', 'create', 'addChats', 'rename', 'remove']) expect(api[method]).not.toHaveBeenCalled();
  conn.getMyUserId = () => wid('me@c.us') as any;
  api.addChats.mockImplementationOnce(async () => { conn.getMyUserId = () => wid('other@c.us') as any; });
  expect(await service.changeList('1', ['c@c.us'], ['a@c.us'], 'me@c.us')).toEqual({ unknown: true });
  expect(api.removeChats).not.toHaveBeenCalled();
});

it('forgets deleted chats at logout and does not accept a late contact read for a different number', async () => {
  const service = new WAProService();
  vi.spyOn(service as any, 'isReadyFor').mockReturnValue(true);
  watchLists();
  chatRemoved!({ id: wid('a@c.us') });
  events.get('conn.logout')!();
  expect(readLists()!.removedChats).toEqual({});
  window.WPP!.contact.list = async () => {
    window.WPP!.conn.getMyUserId = () => wid('other@c.us') as any;
    return [];
  };
  expect(await service.getLists('me@c.us')).toBeNull();
});

it('reads back the first change if the next call gives no answer', async () => {
  api.removeChats.mockRejectedValueOnce(new Error('timeout'));
  expect(await changeList('1', ['c@c.us'], ['a@c.us'])).toEqual({ changed: ['c@c.us'], unknown: true });
});

it('will not create a second label while a matching name already exists', async () => {
  labels[0].name = 'Cafe\u0301';
  expect(await createList('Café')).toEqual({ unknown: true });
  expect(api.create).not.toHaveBeenCalled();
});

it('does not report an interrupted creation or deletion as a refusal', async () => {
  api.create.mockRejectedValueOnce(new Error('timeout'));
  api.remove.mockRejectedValueOnce(new Error('timeout'));
  expect(await createList('Gold')).toEqual({ unknown: true });
  expect(await deleteList('1')).toEqual({ unknown: true });
});

it('leaves an unreadable label alone if its collection disappears before the write', async () => {
  expect(await renameList('6', 'Gold')).toHaveProperty('error');
  expect(await deleteList('6')).toEqual({ unknown: true });
  expect(api.remove).not.toHaveBeenCalled();
  expect(api.rename).not.toHaveBeenCalled();
});

it('preserves colour zero for label editing and creation and list creation', async () => {
  const service = new WAProService();
  const add = window.WPP!.labels.addNewLabel = vi.fn();
  await service.callWPPMethod('labels', 'editLabel', { labelId: '1', name: 'VIP', color: 0 });
  await service.callWPPMethod('labels', 'addNewLabel', { name: 'New', color: 0 });
  expect(api.editLabel).toHaveBeenCalledWith('1', { name: 'VIP', labelColor: 0 });
  expect(add).toHaveBeenCalledWith('New', { labelColor: 0 });
  await service.createList('New', 0, 'me@c.us');
  expect(api.create).toHaveBeenCalledWith('New', [], 0);
});

it('rejects 51 chats at the page before either call', async () => {
  const ids = Array.from({ length: 51 }, (_, i) => `m${i}@c.us`);
  stub(ids);
  expect(await changeList('1', ids.slice(0, 26), ids.slice(26))).toHaveProperty('error');
  expect(api.addChats).not.toHaveBeenCalled();
  expect(api.removeChats).not.toHaveBeenCalled();
});

it('timestamps the labels before reading contacts and ignores membership order', async () => {
  const service = new WAProService();
  vi.spyOn(service as any, 'isReadyFor').mockReturnValue(true);
  const at = Date.now();
  const list = vi.spyOn(window.WPP!.contact, 'list').mockImplementation(async () => { vi.advanceTimersByTime(31000); return []; });
  labels[0].labelItemCollection = items('a@c.us', 'b@lid');
  const first = await service.getLists('me@c.us') as any;
  expect(first.readAt).toBe(at);
  labels[0].labelItemCollection._models.reverse();
  expect(await service.getLists('me@c.us', first.revision)).toEqual({ unchanged: true });
  expect(list).toHaveBeenCalledOnce();
});

it('takes the exact chat from a collection removal and cancels it on addition', async () => {
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const collection = labels[0].labelItemCollection = Object.assign(new EventEmitter(), items());
  watchLists();
  const page = (readLists() as any).page;
  for (const type of ['remove', 'add']) {
    collection.emit(type, { parentType: 'Chat', parentId: wid('a@c.us') });
    collection.emit(type, { parentType: 'Contact', parentId: wid('b@lid') });
  }
  await Promise.resolve();
  const details = post.mock.calls.map(([msg]) => msg).filter(msg => msg.type === 'UPDATE_LABEL_EVENT');
  expect(details).toMatchObject(['remove', 'add'].map(type => ({
    payload: { chatId: 'a@c.us', type, labelIds: ['1'], page, number: 'me@c.us' },
  })));
});

it('only sends a refresh signal after a number change and starts fresh without logout', async () => {
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  watchLists();
  const first = readLists() as any;
  chatRemoved!({ id: wid('c@c.us') });
  await Promise.resolve();
  post.mockClear();
  window.WPP!.conn.getMyUserId = () => wid('other@c.us') as any;
  events.get('chat.update_label')!({ chat: { id: wid('a@c.us') }, ids: [1], type: 'remove' });
  await Promise.resolve();
  expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'LISTS_CHANGED' }), '*');
  expect(readLists()).toMatchObject({ removedChats: {}, page: expect.not.stringMatching(first.page) });
});

it('reports the confirmed addition if removal gives a coded error', async () => {
  api.removeChats.mockRejectedValueOnce({ code: 'list_not_found' });
  expect(await changeList('1', ['c@c.us'], ['a@c.us'])).toEqual({ changed: ['c@c.us'], unknown: true });
});

it.each(['inactive', 'loading'])('does not confirm a change when the collection becomes %s', async kind => {
  api.removeChats.mockImplementationOnce(async () => {
    labels[0].labelItemCollection = items();
    if (kind === 'inactive') labels[0].isActive = false;
    else labels[0].labelItemCollection.isLoaded = false;
  });
  const result = changeList('1', [], ['a@c.us']);
  await vi.advanceTimersByTimeAsync(3100);
  expect(await result).toEqual({ changed: [], unknown: true });
});

it('accepts exactly 50 chats at the page including both ID formats', async () => {
  const ids = Array.from({ length: 50 }, (_, index) => `p${index}@${index % 2 ? 'lid' : 'c.us'}`);
  stub(ids);
  labels[0].labelItemCollection = items(...ids.slice(25));
  expect(await changeList('1', ids.slice(0, 25), ids.slice(25))).toEqual({ changed: ids });
  expect(api.addChats).toHaveBeenCalledExactlyOnceWith('1', ids.slice(0, 25));
  expect(api.removeChats).toHaveBeenCalledExactlyOnceWith('1', ids.slice(25));
});

it('keeps an uncoded rename rejection unconfirmed', async () => {
  api.rename.mockRejectedValueOnce(new Error('Still processing'));
  expect(await renameList('1', 'Gold')).toEqual({ unknown: true });
});

it('checks one label name without enumerating chats or contacts', () => {
  const service = new WAProService();
  vi.spyOn(service as any, 'isReadyFor').mockReturnValue(true);
  const contacts = vi.spyOn(window.WPP!.contact, 'list');
  expect(service.getListName('1', 'me@c.us')).toBe('VIP');
  expect(service.getListName('1', 'other@c.us')).toBeNull();
  expect(service.getListName('5', 'me@c.us')).toBeNull();
  expect(contacts).not.toHaveBeenCalled();
  expect(api.list).not.toHaveBeenCalled();
});

it.each(['name', 'members'])('leaves the label if its %s changed before a deletion retry', async field => {
  const requested = { name: 'VIP', chats: ['a@c.us'] };
  if (field === 'name') labels[0].name = 'Silver';
  else labels[0].labelItemCollection = items('b@lid');
  expect(await deleteList('1', 'me@c.us', requested)).toEqual({ unknown: true });
  expect(api.remove).not.toHaveBeenCalled();
});

it('counts stored Chat entries without a loaded chat before deleting a label', async () => {
  const request = { name: 'VIP', chats: ['a@c.us'] };
  expect(await deleteList('1', 'me@c.us', request)).toEqual({ unknown: true });
  expect(api.remove).not.toHaveBeenCalled();
});
