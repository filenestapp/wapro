import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WAProService } from '../../content/services/WAProService';
import { changeList, createList, deleteList, readLists, renameList } from '../../content/services/whatsappLists';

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
  conn: { isMainReady: () => true },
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
    create: vi.fn(async () => 9), rename: vi.fn(), remove: vi.fn(), editLabel: vi.fn(),
    getColorPalette: vi.fn(() => ['#ff0000', '#00ff00', '#0000ff']),
  };
  stub();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('reads the labels that a person made or uses, with the chats that are here', () => {
  expect(readLists()).toEqual({
    removedChats: {},
    page: expect.any(String),
    isEditable: true,
    hasLabels: true,
    chatIds: ['a@c.us', 'b@lid', 'c@c.us'],
    lists: [
      { id: '1', name: 'VIP', colorHex: '#ff0000', chats: ['a@c.us'], isPreset: false },
      { id: '2', name: 'New order', colorHex: undefined, chats: ['b@lid'], isPreset: true },
      { id: '3', name: 'Paid', colorHex: undefined, chats: [], isPreset: true },
      { id: '6', name: 'Empty', colorHex: undefined, chats: [], isPreset: false },
    ],
  });
});

it('knows nothing before the chats are loaded', async () => {
  stub([]);
  expect(readLists()).toBeNull();
  stub();
  const service = new (WAProService as any)();
  expect(await service.getLists()).toBeNull();
  vi.advanceTimersByTime(31_000);
  expect((await service.getLists()).lists).toHaveLength(4);
});

it('says which other ID the person of a chat has, if there is only one', async () => {
  const person = (id: string, phoneNumber?: string) => ({ id: wid(id), phoneNumber: phoneNumber && wid(phoneNumber) });
  contacts = [person('b@lid', 'b@c.us'), person('x@lid', 'a@c.us'), person('y@lid', 'a@c.us'), person('nochat@lid', 'nochat@c.us')];
  const service = new (WAProService as any)();
  vi.spyOn(service, 'isReadyFor').mockReturnValue(true);
  expect((await service.getLists()).linked).toEqual({ 'b@lid': 'b@c.us', 'b@c.us': 'b@lid' });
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
  expect(await answer).toEqual({ changed: [] });
});

it('makes a list with the closest colour, and gives refusals back as a code', async () => {
  expect(await createList('Lead', '#22ee11')).toEqual({ id: '9' });
  expect(api.create).toHaveBeenCalledWith('Lead', [], '#00ff00');
  api.create.mockRejectedValue(Object.assign(new Error('No'), { code: 'list_limit' }));
  expect(await createList('Lead')).toEqual({ error: 'list_limit' });
  api.rename.mockImplementation(async (id: string, name: string) => { labels[0].name = name; });
  expect(await renameList('1', ' Gold')).toEqual({});
  // It says yes and does nothing.
  api.rename.mockImplementation(async () => {});
  const answer = renameList('1', 'Silver');
  await vi.advanceTimersByTimeAsync(3100);
  expect(await answer).toEqual({ error: 'not_renamed' });
  api.rename.mockRejectedValue(new Error('No'));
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
  expect(JSON.stringify(post.mock.calls)).toContain('{"chatId":"a@c.us","labelIds":["1"],"type":"remove"}');
});
