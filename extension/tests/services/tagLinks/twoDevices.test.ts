import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { editTags } from '../../../src/pages/Contacts/utils/editContact';
import { setOwner } from '../../../src/services/accountDatabase';
import { apiClient, APIError } from '../../../src/services/apiClient';
import { setOpenNumber } from '../../../src/services/auth/sessionStore';
import { authService } from '../../../src/services/authService';
import { billingService } from '../../../src/services/billingService';
import { contactService } from '../../../src/services/contactService';
import { customTagService } from '../../../src/services/customTagService';
import { hybridDataProvider } from '../../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../../src/services/dataProviders/syncQueue';
import { changeWaits } from '../../../src/services/sync/deletedHere';
import { contactSyncManager } from '../../../src/services/sync/contactSyncManager';
import { customTagSyncManager } from '../../../src/services/sync/customTagSyncManager';
import { syncUserSettings } from '../../../src/services/sync/settingsSyncManager';
import { TagLinks } from '../../../src/services/tagLinks';
import { TAGS_EDITED_EVENT } from '../../../src/services/tagLinks/keys';
import { isCloudSyncEnabled } from '../../../src/services/syncTimeManager';
import whatsappService from '../../../src/services/whatsapp';
import { closeAllDatabases, db, getCurrentDatabase, initializeDatabase, switchUserDatabase } from '../../../src/utils/database';
import { invalidateContactCache } from '../../../src/utils/database/contactCache';
import { DefaultCustomData } from '../../../src/utils/functions';
import { ContactCloud } from '../contactCloud';
import { FakeWhatsApp } from './fakeWhatsApp';

vi.mock('../../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }));

const number = '6580000000@c.us';
const devices = ['first@c.us', 'second@c.us'];
const people = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => `${name}@c.us`);

/** Contacts, tags and settings of one user, with the rules of the server. */
class Cloud extends ContactCloud {
  isDown = false;
  /** Runs once, when the contacts are read. */
  whileContactsAreRead?: () => void;
  tags = new Map<string, any>();
  settings = new Map<string, any>();
  private clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  private contactRequest = this.request;

  request = async (path: string, options: any = {}): Promise<any> => {
    const { method = 'GET', body } = options;
    if (path.startsWith('/user/sync/contacts') && method === 'GET') {
      this.whileContactsAreRead?.();
      this.whileContactsAreRead = undefined;
    }
    const id = decodeURIComponent(path.split('/').at(-1)!);
    if (path.startsWith('/user/settings')) {
      if (method === 'GET') return { code: 0, data: { settings: this.clone([...this.settings.values()]) } };
      this.settings.set(id, this.clone({ key: id, value: body.value, updatedAt: new Date() }));
      return { code: 0, data: { setting: this.clone(this.settings.get(id)) } };
    }
    if (path.startsWith('/user/sync/custom-tags')) {
      for (const tag of body?.tags ?? []) {
        const saved = this.tags.get(tag.id);
        if (!saved || new Date(tag.updatedAt) > new Date(saved.updatedAt)) this.tags.set(tag.id, this.clone(tag));
      }
      return { code: 0, data: { tags: this.clone([...this.tags.values()]) } };
    }
    if (path.startsWith('/user/custom-tags')) {
      if (method === 'GET') return { code: 0, data: { data: this.clone([...this.tags.values()]) } };
      if (method === 'POST' && this.tags.has(body.id)) throw new APIError('Internal error', 500, 500, null, false);
      if (method !== 'POST' && !this.tags.has(id)) throw new APIError('Internal error', 500, 500, null, false);
      if (method === 'DELETE') Object.assign(this.tags.get(id), { deleted: true, version: this.tags.get(id).version + 1 });
      else this.tags.set(body.id, this.clone({ version: 1, ...body, deleted: false }));
      return { code: 0, data: { data: body } };
    }
    return this.contactRequest(path, options);
  };
}

let cloud: Cloud;
let whatsapp: FakeWhatsApp;
let links: Record<string, TagLinks>;

const use = (device: string) => { switchUserDatabase(device); invalidateContactCache(); };
/** In the order of appStartupManager. */
const readCloud = async () => {
  if (cloud.isDown) return false;
  const contacts = await contactSyncManager.performSync();
  const { status } = await customTagSyncManager.performSync();
  await syncUserSettings();
  invalidateContactCache();
  return status === 'succeeded' && contacts.status === 'succeeded';
};
const sync = async () => {
  await syncQueue.processQueue();
  await contactSyncManager.performSync();
  await readCloud();
};
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const taggedHere = async (name: string) => (await contactService.list()).filter(contact => contact.customData?.customTags?.includes(name)).map(({ id }) => id).sort();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T00:00:00Z') });
  cloud = new Cloud();
  whatsapp = new FakeWhatsApp();
  people.forEach(id => { whatsapp.chats.add(id); cloud.add(id, { ...DefaultCustomData(), customTags: [] }, { version: 5, contactInfo: { id, name: id } }); });
  vi.spyOn(apiClient, 'request').mockImplementation(cloud.request as any);
  vi.spyOn(whatsappService, 'request').mockImplementation(whatsapp.request);
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({
    ...state, userId: 1, isOnline: true,
    userAuth: { tenant: { id: 10 }, user: { id: 1, externalId: getCurrentDatabase().name.replace('WAProDatabase-', '') } },
  }) as any);
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any);
  setOpenNumber(number);
  hybridDataProvider.setOnlineStatus(true);
  hybridDataProvider.setSyncEnabled(true);
  links = {};
  for (const device of devices) {
    await initializeDatabase(device, { skipDefaults: true });
    invalidateContactCache();
    await Promise.all([db.contacts.clear(), db.settings.clear(), db.customTags.clear()]);
    await setOwner('10:1');
    await syncQueue.clearQueue();
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    links[device] = new TagLinks();
    (links[device] as any).cloud = { isRead: async () => true, read: readCloud };
    await sync();
  }
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
afterAll(() => closeAllDatabases());

/** Until nothing more can be on its way. */
const settle = async () => {
  for (let round = 0; round < 8; round++) {
    for (const device of devices) {
      use(device);
      await sync();
      await links[device].run();
      for (const [tagId, link] of Object.entries(links[device].getView().links)) {
        for (const side of ['removed', 'untagged'] as const) if (link[side].length > 0) await links[device].apply(tagId, side, link[side]);
      }
      later(150_000);
    }
  }
};
/** One name for the tag everywhere, and the same people with it. */
const expectSame = async () => {
  const [label] = [...whatsapp.lists.values()];
  for (const device of devices) {
    use(device);
    expect((await customTagService.list()).map(({ name }) => name)).toEqual([label.name]);
    expect(await taggedHere(label.name)).toEqual([...label.chats].sort());
  }
  const tags = new Set([...cloud.contacts.values()].flatMap(({ customData }) => customData.customTags));
  expect([...tags].filter(name => name !== label.name)).toEqual([]);
  return [...label.chats].sort();
};

it.each(['re-add', 'add after a break', 'remove after a break'])('compares a local tag edit before the cloud replies: %s', async action => {
  const [a, b] = people;
  const adding = action !== 'remove after a break';
  const label = whatsapp.add('VIP', action === 'add after a break' ? [b] : [a, b]);
  const panel = links[devices[0]];
  use(devices[0]);
  expect(await isCloudSyncEnabled()).toBe(true);
  await panel.run();
  const [tag] = await customTagService.list();
  panel.start({ isRead: async () => true, read: readCloud });
  const notified = vi.fn();
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  try {
    if (action === 're-add') {
      whatsapp.lists.get(label)!.chats.delete(a);
      await panel.run();
      await editTags(contactService, { id: a }, () => []);
      later(31_000);
    } else later(11 * 60_000);
    window.addEventListener(TAGS_EDITED_EVENT, notified);
    const patch = vi.fn();
    vi.mocked(apiClient.request).mockImplementation(async (path, options) => {
      if (options?.method === 'PATCH') {
        patch(notified.mock.calls.length);
        if (patch.mock.calls.length === 1) await reply;
      }
      return cloud.request(path, options);
    });
    const edit = editTags(contactService, { id: a }, () => adding ? ['VIP'] : []);
    try {
      await vi.waitFor(() => expect(patch).toHaveBeenCalled());
      await panel.run();
      expect(await taggedHere('VIP')).toEqual(adding ? [a, b] : [b]);
      expect(whatsapp.members(label)).toEqual(adding ? [a, b] : [b]);
      expect(patch).toHaveBeenCalledWith(1);
    } finally {
      release();
      await edit;
    }
    await panel.run();
    expect(notified).toHaveBeenCalledTimes(1);
    expect(whatsapp.writes()).toHaveLength(1);
    expect(panel.getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
  } finally {
    window.removeEventListener(TAGS_EDITED_EVENT, notified);
    panel.stop();
  }
});

it('keeps a rolled-back tag edit out of both the panel and cloud', async () => {
  const [a, b] = people;
  use(devices[0]);
  expect(await isCloudSyncEnabled()).toBe(true);
  whatsapp.add('VIP', [b]);
  const panel = links[devices[0]];
  await panel.run();
  panel.start({ isRead: async () => true, read: readCloud });
  const notified = vi.fn();
  window.addEventListener(TAGS_EDITED_EVENT, notified);
  try {
    const settings = getCurrentDatabase().settings;
    const put = settings.put.bind(settings);
    vi.spyOn(settings, 'put').mockImplementation(async row => {
      const result = await put(row);
      if (row.key.startsWith('tagLinkState:edit:')) throw new Error('No space');
      return result;
    });
    cloud.requests = [];
    await expect(editTags(contactService, { id: a }, () => ['VIP'])).rejects.toThrow('No space');
    expect((await db.contacts.get(a))!.customData.customTags).toEqual([]);
    expect(await settings.where('key').startsWith('tagLinkState:edit:').count()).toBe(0);
    expect(notified).not.toHaveBeenCalled();
    expect(cloud.requests.some(r => r.method === 'PATCH')).toBe(false);
  } finally {
    window.removeEventListener(TAGS_EDITED_EVENT, notified);
    panel.stop();
  }
});

it('asks after restarting with a refused removal outside the last membership', async () => {
  const [a, b] = people;
  use(devices[0]);
  expect(await isCloudSyncEnabled()).toBe(true);
  const label = whatsapp.add('VIP', [b]);
  const panel = links[devices[0]];
  await panel.run();
  const [tag] = await customTagService.list();
  whatsapp.lists.get(label)!.chats.add(a);
  panel.start({ isRead: async () => true, read: readCloud });
  try {
    cloud.requests = [];
    await editTags(contactService, { id: a }, () => ['VIP']);
    await editTags(contactService, { id: a }, () => []);
    expect(cloud.requests.filter(r => r.method === 'PATCH')).toHaveLength(2);
    whatsapp.refusal = 'refused';
    await panel.run();
    expect(whatsapp.writes()).toMatchObject([{ type: 'CHANGE_LIST', payload: { remove: [a] } }]);
    expect(panel.getView().links[tag.id!].isRefused).toBe(true);
  } finally {
    panel.stop();
  }
  whatsapp.refusal = null;
  const restarted = new TagLinks();
  restarted.start({ isRead: async () => true, read: readCloud });
  try {
    await restarted.run();
    later(31_000);
    await restarted.run();
    expect(await taggedHere('VIP')).toEqual([b]);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(whatsapp.writes()).toHaveLength(1);
    expect(restarted.getView().links[tag.id!].untagged).toEqual([a]);
  } finally {
    restarted.stop();
  }
});

it.each(['timeout', 'unknown', 'partial'].flatMap(reply =>
  ['restart', 'long idle'].map(gap => ({ reply, gap }))
))('asks about an unconfirmed removal outside the last membership after $gap: $reply', async ({ reply, gap }) => {
  const [a, b, c] = people;
  use(devices[0]);
  expect(await isCloudSyncEnabled()).toBe(true);
  const label = whatsapp.add('VIP', [b]);
  const panel = links[devices[0]];
  await panel.run();
  const [tag] = await customTagService.list();
  const targets = reply === 'partial' ? [a, c] : [a];
  const chats = whatsapp.lists.get(label)!.chats;
  panel.start({ isRead: async () => true, read: readCloud });
  try {
    for (const id of targets) {
      chats.add(id);
      await editTags(contactService, { id }, () => ['VIP']);
      await editTags(contactService, { id }, () => []);
    }
    vi.mocked(whatsappService.request).mockImplementation(async (type, payload) => {
      if (type !== 'CHANGE_LIST') return whatsapp.request(type, payload);
      whatsapp.requests.push({ type, payload });
      if (reply === 'timeout') throw new Error('No reply');
      if (reply === 'unknown') return { unknown: true };
      chats.delete(c);
      return { changed: [c] };
    });
    await panel.run();
    expect(whatsapp.writes()).toMatchObject([{ payload: { remove: targets } }]);
    expect((await db.settings.get(`tagLinkState:${tag.id}`))?.value).toMatchObject({ members: [b], pending: { [a]: false } });
  } finally {
    panel.stop();
    vi.mocked(whatsappService.request).mockImplementation(whatsapp.request);
  }
  if (gap === 'long idle') later(11 * 60_000);
  const next = gap === 'restart' ? new TagLinks() : panel;
  next.start({ isRead: async () => true, read: readCloud });
  try {
    await next.run();
    later(31_000);
    await next.run();
    expect(await taggedHere('VIP')).toEqual([b]);
    expect(cloud.contacts.get(a)!.customData.customTags).toEqual([]);
    expect(whatsapp.members(label)).toEqual([a, b]);
    expect(whatsapp.writes()).toHaveLength(1);
    expect(next.getView().links[tag.id!].untagged).toEqual([a]);
  } finally {
    next.stop();
  }
});

it('two devices that see a new label at the same moment make one tag', async () => {
  whatsapp.add('VIP', [people[0]]);
  // The second one reads the cloud before the first one has written to it.
  let isFirst = true;
  (links[devices[0]] as any).cloud.read = async () => {
    if (isFirst) {
      isFirst = false;
      use(devices[1]);
      await links[devices[1]].run();
      use(devices[0]);
      return true;
    }
    return readCloud();
  };
  use(devices[0]);
  await links[devices[0]].run();
  await settle();
  expect(await expectSame()).toEqual([people[0]]);
  expect(cloud.tags.size).toBe(1);
  for (const device of devices) { use(device); expect(await db.syncQueue.count()).toBe(0); }
});

it('renaming a tag on one device never takes it from anybody', async () => {
  whatsapp.add('VIP', people.slice(0, 4));
  await settle();
  use(devices[0]);
  await links[devices[0]].rename((await customTagService.list())[0], 'Gold');
  // The other device gets the contacts first.
  use(devices[1]);
  await contactSyncManager.performSync();
  invalidateContactCache();
  await links[devices[1]].run();
  expect(whatsapp.members('1')).toEqual(people.slice(0, 4));
  await settle();
  expect(await expectSame()).toEqual(people.slice(0, 4));
  expect(whatsapp.lists.get('1')!.name).toBe('Gold');
});

it('deleting a tag on one device leaves the label and does not come back', async () => {
  whatsapp.add('VIP', people.slice(0, 4));
  await settle();
  use(devices[0]);
  await links[devices[0]].remove((await customTagService.list())[0], false);
  // The other device still has the tag when nobody has it any more.
  use(devices[1]);
  await contactSyncManager.performSync();
  invalidateContactCache();
  await links[devices[1]].run();
  expect(whatsapp.members('1')).toEqual(people.slice(0, 4));
  await settle();
  expect(whatsapp.members('1')).toEqual(people.slice(0, 4));
  for (const device of devices) {
    use(device);
    expect(await customTagService.list()).toEqual([]);
    expect(await taggedHere('VIP')).toEqual([]);
  }
});

it.each(['switches the link off', 'deletes the tag'])('another device %s while this one reads the contacts', async what => {
  whatsapp.add('VIP', people.slice(0, 2));
  await settle();
  use(devices[1]);
  const [tag] = await customTagService.list();
  // Something is to be done, so the cloud is read again.
  await editTags(contactService, { id: people[3] }, () => ['VIP']);
  whatsapp.requests = [];
  cloud.whileContactsAreRead = () => {
    const key = `tagLink:${number}:${tag.id}`;
    cloud.settings.set(key, { key, value: { on: false, labelId: '1', name: 'VIP' }, updatedAt: new Date(Date.now() + 1000).toISOString() });
    if (what === 'deletes the tag') for (const id of people) cloud.edit(id, { customTags: [] });
  };
  await links[devices[1]].run();
  expect(cloud.whileContactsAreRead).toBeUndefined();
  expect(whatsapp.writes()).toEqual([]);
  expect(whatsapp.members('1')).toEqual(people.slice(0, 2));
});

it.each(['another one switched the link off', 'the cloud cannot be read'])('a device does not go on with what it knew before: %s', async what => {
  whatsapp.add('VIP', people.slice(0, 4));
  await settle();
  if (what === 'another one switched the link off') {
    use(devices[0]);
    await links[devices[0]].setLinked((await customTagService.list())[0], false);
  } else cloud.isDown = true;
  use(devices[1]);
  whatsapp.lists.get('1')!.chats.delete(people[0]);
  whatsapp.lists.get('1')!.chats.add(people[4]);
  await editTags(contactService, { id: people[1] }, () => []);
  whatsapp.requests = [];
  for (let round = 0; round < 3; round++) { await links[devices[1]].run(); later(60_000); }
  expect(await taggedHere('VIP')).toEqual([people[0], people[2], people[3]]);
  expect(whatsapp.writes()).toEqual([]);
  if (what === 'another one switched the link off') return;
  cloud.isDown = false;
  await settle();
  expect(await expectSame()).toEqual(people.slice(2, 5));
});

/** Then every edit waits in the queue. */
const turnSyncOff = async () => {
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
  hybridDataProvider.setSyncEnabled(false);
  (links[devices[0]] as any).cloud.read = async () => true;
};

it.each(['after a message', 'and synced it'])('a label that is added after a note gives the tag without a question: the note was written %s', async what => {
  const [first, id] = people;
  const label = whatsapp.add('VIP', [first]);
  use(devices[0]);
  await links[devices[0]].run();
  const [tag] = await customTagService.list();
  later(10_000);
  if (what === 'after a message') await contactService.updateCustomData(id, { lastMessageTimestamp: Date.now() } as any);
  await contactService.updateCustomData(id, { notes: 'x' } as any);
  await links[devices[0]].run();
  later(60_000);
  if (what === 'and synced it') { await readCloud(); await links[devices[0]].run(); }
  whatsapp.lists.get(label)!.chats.add(id);
  for (let round = 0; round < 3; round++) {
    await links[devices[0]].run();
    expect(links[devices[0]].getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
    later(31_000);
  }
  expect(await taggedHere('VIP')).toEqual([first, id]);
});

it.each([
  'nothing else waits', 'another edit waits by now', 'the cloud refused them, and they are sent again',
])('a tag that another device gave and took off while three offline edits were sent does not come back without a question: %s', async what => {
  const [first, id] = people;
  const label = whatsapp.add('VIP', [first]);
  await settle();
  use(devices[0]);
  const edit = (notes: string) => contactService.updateCustomData(id, { notes } as any);
  hybridDataProvider.setOnlineStatus(false);
  for (const notes of ['x', 'y', 'z']) await edit(notes);
  await links[devices[0]].run();
  const [waiting] = await db.syncQueue.toArray();
  // Closed. The edits are sent at the next start, before anything is compared.
  links[devices[0]] = Object.assign(new TagLinks(), { cloud: (links[devices[0]] as any).cloud });
  hybridDataProvider.setOnlineStatus(true);
  await sync();
  expect(await db.syncQueue.count()).toBe(0);
  use(devices[1]);
  await sync();
  await editTags(contactService, { id }, () => ['VIP']);
  await links[devices[1]].run();
  expect(whatsapp.members(label)).toEqual([first, id]);
  // It is closed before it takes the label off too.
  await editTags(contactService, { id }, () => []);
  use(devices[0]);
  await sync();
  if (what !== 'nothing else waits') {
    // The cloud can be read at this moment, but takes no changes.
    vi.spyOn(hybridDataProvider as any, 'maySendNow').mockReturnValue(false);
    vi.spyOn(syncQueue, 'processQueue').mockResolvedValue();
    await edit('new');
    expect(await db.syncQueue.count()).toBe(1);
    const [row] = await db.syncQueue.toArray();
    if (what.startsWith('the cloud refused')) {
      await db.syncQueue.delete(row.id);
      await db.syncQueue.add({ ...waiting, retryCount: 1 });
    }
  }
  for (let round = 0; round < 4; round++) { await links[devices[0]].run(); later(31_000); }
  expect(await taggedHere('VIP')).toEqual([first]);
  const [tag] = await customTagService.list();
  expect(links[devices[0]].getView().links[tag.id!].untagged).toEqual([id]);
});

it.each([
  ['a note', 5], ['the time of a message, and nobody has edited the contact', 1],
])('while an edit cannot be sent, a tag that another device gave and took off does not come back without a question: %s', async (what, version) => {
  const [first] = people;
  const id = 'new@c.us';
  cloud.add(id, { ...DefaultCustomData(), customTags: [] }, { version, contactInfo: { id, name: id } });
  whatsapp.chats.add(id);
  const label = whatsapp.add('VIP', [first]);
  await settle();
  use(devices[0]);
  hybridDataProvider.setOnlineStatus(false);
  await contactService.updateCustomData(id, (what.startsWith('a note') ? { notes: 'x' } : { lastMessageTimestamp: Date.now() }) as any);
  await links[devices[0]].run();
  links[devices[0]] = Object.assign(new TagLinks(), { cloud: (links[devices[0]] as any).cloud });
  hybridDataProvider.setOnlineStatus(true);
  use(devices[1]);
  await sync();
  await editTags(contactService, { id }, () => ['VIP']);
  await links[devices[1]].run();
  expect(whatsapp.members(label)).toEqual([first, id]);
  await editTags(contactService, { id }, () => []);
  use(devices[0]);
  // The cloud can be read, but takes no changes.
  vi.spyOn(syncQueue, 'processQueue').mockResolvedValue();
  await readCloud();
  expect(await db.syncQueue.count()).toBe(1);
  for (let round = 0; round < 4; round++) { await links[devices[0]].run(); later(31_000); }
  expect(await taggedHere('VIP')).toEqual([first]);
  const [tag] = await customTagService.list();
  expect(links[devices[0]].getView().links[tag.id!].untagged).toEqual([id]);
});

it.each(['is still there', 'was dismissed'])('a tag that another device gave and took off does not come back without a question after the cloud has refused four edits: the refusal %s', async what => {
  const [first, id] = people;
  const label = whatsapp.add('VIP', [first]);
  await settle();
  use(devices[0]);
  hybridDataProvider.setOnlineStatus(false);
  for (const notes of ['w', 'x', 'y', 'z']) await contactService.updateCustomData(id, { notes } as any);
  hybridDataProvider.setOnlineStatus(true);
  const refusing = vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, options: any) => {
    if (options?.method && options.method !== 'GET' && path.startsWith('/user/contacts')) throw new APIError('Refused', 400, 400, null, false);
    return cloud.request(path, options);
  }) as any);
  await syncQueue.processQueue();
  expect((await db.syncQueue.toArray()).map(({ refused }) => refused)).toEqual([true]);
  await links[devices[0]].run();
  refusing.mockImplementation(cloud.request as any);
  links[devices[0]] = Object.assign(new TagLinks(), { cloud: (links[devices[0]] as any).cloud });
  use(devices[1]);
  await sync();
  await editTags(contactService, { id }, () => ['VIP']);
  await links[devices[1]].run();
  expect(whatsapp.members(label)).toEqual([first, id]);
  await editTags(contactService, { id }, () => []);
  use(devices[0]);
  if (what === 'was dismissed') await syncQueue.dismissRefused();
  await sync();
  for (let round = 0; round < 4; round++) { await links[devices[0]].run(); later(31_000); }
  expect(await taggedHere('VIP')).toEqual([first]);
  const [tag] = await customTagService.list();
  expect(links[devices[0]].getView().links[tag.id!].untagged).toEqual([id]);
});

it.each([
  ['a note', 0], ['a note and then a message', 0], ['a note', 90_000], ['a note', -60 * 60_000], ['a message', 0], ['another label', 0],
])('a label that is added while %s is still being sent, %i ms after it', async (what, ms) => {
  const labels = ['VIP', 'Two'].map(name => whatsapp.add(name, [people[0]]));
  use(devices[0]);
  await links[devices[0]].run();
  let arrive!: () => void;
  const arrives = new Promise<void>(resolve => { arrive = resolve; });
  const id = people[1];
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, options: any) => {
    if (options?.method && options.method !== 'GET' && path.startsWith('/user/contacts')) await arrives;
    return cloud.request(path, options);
  }) as any);
  const edits: Array<Promise<unknown>> = [];
  if (what.startsWith('a note')) edits.push(contactService.updateCustomData(id, { notes: 'x' } as any));
  if (what.endsWith('message')) edits.push(contactService.updateCustomData(id, { lastMessageTimestamp: Date.now() } as any));
  if (what === 'another label') edits.push(editTags(contactService, { id }, () => ['Two']));
  await vi.waitFor(async () => expect(await changeWaits('contact', id)).toBe(true));
  later(ms);
  whatsapp.lists.get(labels[0])!.chats.add(id);
  await links[devices[0]].run();
  arrive();
  await Promise.all(edits);
  for (let round = 0; round < 3; round++) { later(31_000); await syncQueue.processQueue(); await links[devices[0]].run(); }
  // It takes much too long, or the clock was set back, so nobody knows what the cloud has.
  const isAsked = ms !== 0;
  expect(await taggedHere('VIP')).toEqual(isAsked ? [people[0]] : people.slice(0, 2));
  const tag = (await customTagService.list()).find(({ name }) => name === 'VIP')!;
  expect(links[devices[0]].getView().links[tag.id!].untagged).toEqual(isAsked ? [id] : []);
});

it.each([[true, true], [true, false], [false, true], [false, false]])('a message, a note and 30 seconds later a label: no question, Cloud Sync on: %s, compared in between: %s', async (isOn, isCompared) => {
  const label = whatsapp.add('VIP', [people[0]]);
  use(devices[0]);
  if (!isOn) await turnSyncOff();
  await links[devices[0]].run();
  const [tag] = await customTagService.list();
  for (const id of people.slice(1)) {
    await contactService.updateCustomData(id, { lastMessageTimestamp: Date.now() } as any);
    await contactService.updateCustomData(id, { notes: 'x' } as any);
    if (isCompared) await links[devices[0]].run();
    later(30_000);
    whatsapp.lists.get(label)!.chats.add(id);
    for (let round = 0; round < 3; round++) {
      await links[devices[0]].run();
      expect(links[devices[0]].getView().links[tag.id!]).toMatchObject({ removed: [], untagged: [] });
      later(31_000);
    }
  }
  expect(await taggedHere('VIP')).toEqual(people);
});

it.each([true, false])('a person who writes notes and adds labels in WhatsApp on one device is asked nothing, Cloud Sync on: %s', async isOn => {
  const label = whatsapp.add('VIP', [people[0]]);
  use(devices[0]);
  await links[devices[0]].run();
  const [tag] = await customTagService.list();
  const questions: string[] = [];
  if (!isOn) await turnSyncOff();
  const compareFor = async (seconds: number) => {
    for (let passed = 0; passed < seconds; passed += 20) {
      later(20_000);
      // The sync runs every 5 minutes, and each message changes the time of the contact.
      if (isOn && Math.floor(Date.now() / 20_000) % 15 === 0) await readCloud();
      await links[devices[0]].run();
      const { removed, untagged } = links[devices[0]].getView().links[tag.id!];
      questions.push(...removed, ...untagged);
    }
  };
  for (const id of people.slice(1)) {
    await contactService.updateCustomData(id, { notes: `Note for ${id}` } as any);
    await compareFor(60);
    await contactService.updateCustomData(id, { lastMessageTimestamp: Date.now() } as any);
    await compareFor(20);
    // Another note and the label before the next comparison.
    if (!isOn) await contactService.updateCustomData(id, { notes: `More for ${id}` } as any);
    whatsapp.lists.get(label)!.chats.add(id);
    await compareFor(80);
  }
  await compareFor(600);
  expect(questions).toEqual([]);
  expect(await db.syncQueue.count() > 0).toBe(!isOn);
  expect(await taggedHere('VIP')).toEqual(people);
});

/** The same numbers every time, so that a failure can be repeated. */
const random = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

it.each(Array.from({ length: 25 }, (_, seed) => seed + 1))('any order of changes ends the same everywhere, and the last one for each person counts (%i)', async seed => {
  const next = random(seed * 7919);
  const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)];
  const label = whatsapp.add('VIP', people.slice(0, 2));
  await settle();
  const wanted = new Set(whatsapp.members(label));
  const untouched = [...people];
  let names = 0;
  while (untouched.length > 1) {
    const device = pick(devices);
    use(device);
    const act = next();
    if (act < 0.45) {
      // Each person is changed once, on one side: what two sides do to the same person at once has no right answer.
      const [id] = untouched.splice(Math.floor(next() * untouched.length), 1);
      const has = !wanted.has(id);
      if (has) wanted.add(id);
      else wanted.delete(id);
      if (next() < 0.5) {
        const [{ name }] = await customTagService.list();
        await editTags(contactService, { id }, (tags: string[]) => (has ? [...tags, name] : tags.filter(tag => tag !== name)));
      } else {
        const { chats } = whatsapp.lists.get(label)!;
        if (has) chats.add(id);
        else chats.delete(id);
        for (const other of devices) {
          use(other);
          (links[other] as any).onLabelEvent({ payload: { type: has ? 'add' : 'remove', chatId: id, labelIds: [label] } });
        }
      }
    } else if (act < 0.5 && names === 0) {
      // Not while an older name is on its way.
      await sync();
      names += 1;
      await links[device].rename((await customTagService.list())[0], `Name ${names}`);
      await settle();
    } else if (act < 0.75) {
      await sync();
    } else {
      await links[device].run();
    }
    later(Math.floor(next() * 40_000));
  }
  await settle();
  expect(await expectSame()).toEqual([...wanted].sort());
});
