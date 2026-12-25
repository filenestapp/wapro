import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editTags, replaceTag } from '../../src/pages/Contacts/utils/editContact';
import { APIError, apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { billingService, planAllowsCloudWrite } from '../../src/services/billingService';
import { contactService } from '../../src/services/contactService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { CONTACTS_CHANGED_EVENT, contactSyncManager } from '../../src/services/sync/contactSyncManager';
import { closeAllDatabases, db, dbUtils, getCurrentDatabase, initializeDatabase, switchUserDatabase } from '../../src/utils/database';
import { currentAccount } from '../../src/services/currentAccount';
import { skippedOf } from '../../src/services/sync/skippedContacts';
import { setOwner } from '../../src/services/accountDatabase';
import { refreshBlockedContacts } from '../../src/services/sync/blockedContacts';
import { DefaultCustomData } from '../../src/utils/functions';
import { ContactCloud } from './contactCloud';

vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: vi.fn(async () => true) }));

vi.mock('../../src/services/billingService', async original => ({ ...(await original() as object), planAllowsCloudWrite: vi.fn(() => true) }));

const id = '15550000011@c.us';
const contactInfo = { id, name: 'Ann' } as any;
const old = { ...DefaultCustomData(), customTags: ['Old'], notes: 'Old note' };
let cloud: ContactCloud;
let workspace = 10;
let signedIn = true;
const inCloud = () => cloud.contacts.get(id)!;
const here = async () => (await db.contacts.get(id))!;

beforeEach(async () => {
  await initializeDatabase('15550000012@c.us', { skipDefaults: true });
  await dbUtils.deleteContact(id); // also from the cache
  await syncQueue.clearQueue();
  await db.settings.clear();
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
  await setOwner('10:1');
  hybridDataProvider.setOnlineStatus(true);
  hybridDataProvider.setSyncEnabled(true);
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: signedIn ? 1 : 0, isOnline: true, userAuth: { tenant: { id: workspace }, user: { id: 1 } } }) as any);
  vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any);
  vi.mocked(planAllowsCloudWrite).mockReturnValue(true);
  vi.mocked(refreshBlockedContacts).mockResolvedValue(true);
  workspace = 10;
  signedIn = true;
  cloud = new ContactCloud();
  cloud.add(id, old, { version: 5 });
  vi.spyOn(apiClient, 'request').mockImplementation(((...args: [string, any]) => cloud.request(...args)) as any);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await syncQueue.clearQueue();
});
afterAll(() => closeAllDatabases());

/** What a new message does. */
const receive = async () => {
  if (!(await contactService.get(id))) await contactService.create({ id, contactInfo, customData: DefaultCustomData() });
  await contactService.update(id, { lastMessage: { id: 'm1' }, lastMessageTimestamp: 20 } as any, contactInfo);
};
const reconnect = async () => {
  hybridDataProvider.setOnlineStatus(true);
  await syncQueue.processQueue();
};

describe('a contact that was deleted in the portal and writes again', () => {
  beforeEach(() => cloud.remove(id));

  it('stays deleted, and the user is not told about a failed change', async () => {
    await receive();
    expect(inCloud().deleted).toBe(true);
    expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [] });
    await contactSyncManager.performSync();
    expect(await here()).toBeUndefined();
  });

  it('comes back with an edit, which stays after the next sync', async () => {
    await receive();
    await contactService.updateCustomData(id, { notes: 'New' });
    await contactService.updateCustomData(id, { customTags: ['Mine'] });
    await contactSyncManager.performSync();
    expect(inCloud()).toMatchObject({ deleted: false, customData: { notes: 'New', customTags: ['Mine'] } });
    expect((await here()).customData).toMatchObject({ notes: 'New', customTags: ['Mine'], lastMessageTimestamp: 20 });
  });

  it('comes back with an edit that was made offline', async () => {
    hybridDataProvider.setOnlineStatus(false);
    await receive();
    await contactService.updateCustomData(id, { notes: 'New' });
    await reconnect();
    await contactSyncManager.performSync();
    expect(inCloud()).toMatchObject({ deleted: false, customData: { notes: 'New' } });
    expect((await here()).customData.notes).toBe('New');
  });

  it('can be added by hand, also with a tag that it had before', async () => {
    await receive();
    await contactService.refresh(id);
    expect(await contactService.get(id)).toBeNull();
    await contactService.create({ id, contactInfo: { ...contactInfo, name: 'Anna', isManual: true }, customData: { ...DefaultCustomData(), customTags: ['Old'] } });
    await contactSyncManager.performSync();
    expect(inCloud()).toMatchObject({ deleted: false, contactInfo: { name: 'Anna' }, customData: { notes: '', customTags: ['Old'] } });
    expect(await here()).toMatchObject({ contactInfo: { name: 'Anna' }, customData: { notes: '', customTags: ['Old'] } });
  });
});

describe('a contact that the cloud has as deleted and WhatsApp still reports', () => {
  const automatic = () => contactService.update(id, { lastProfilePictureUpdate: 1, profilePicThumb: '' } as any, contactInfo);
  const changes = () => cloud.requests.filter(({ method, path }) => method === 'PATCH' && path.endsWith(encodeURIComponent(id))).length;
  beforeEach(async () => {
    await contactSyncManager.performSync();
    cloud.remove(id);
  });

  it.each([
    ['a sync', () => contactSyncManager.performSync()],
    ['a sync of this contact', () => contactSyncManager.syncContact(id)],
    ['the upload of the contacts', async () => { await hybridDataProvider.contacts.syncWhatsAppContacts([{ ...contactInfo, name: 'Ann B' }]); await vi.waitFor(() => expect(cloud.requests.at(-1)!.path).toBe('/user/sync/contacts')); await new Promise(done => setTimeout(done)); }],
    ['a refused change', automatic],
    ['a refused message', () => contactService.create({ id: id, contactInfo, customData: DefaultCustomData() }).catch(() => undefined)],
  ])('gets no more automatic changes after %s', async (name, learn) => {
    if (name === 'a refused message') await dbUtils.deleteContact(id);
    await learn();
    if (!(await contactService.get(id))) await dbUtils.syncWhatsAppContacts([contactInfo]);
    const before = changes();
    await automatic();
    await automatic();
    expect(changes()).toBe(before);
    expect((await here()).customData.lastProfilePictureUpdate).toBe(1);
    expect(inCloud().deleted).toBe(true);
    expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [] });
  });

  it.each([
    ['an edit', () => contactService.updateCustomData(id, { notes: 'New' })],
    ['adding it by hand', async () => { await dbUtils.deleteContact(id); await contactService.create({ id, contactInfo: { ...contactInfo, isManual: true }, customData: DefaultCustomData() }); }],
    ['an edit on another device', async () => { cloud.add(id, old, { version: 20 }); await contactSyncManager.performSync(); }],
  ])('gets them again after %s', async (_name, bringBack) => {
    await contactSyncManager.performSync();
    await dbUtils.syncWhatsAppContacts([contactInfo]);
    await bringBack();
    expect(inCloud().deleted).toBe(false);
    const before = changes();
    await automatic();
    expect(changes()).toBe(before + 1);
  });
});

describe('a contact that was deleted in the portal, on a device that does not know it yet', () => {
  beforeEach(async () => {
    await contactSyncManager.performSync();
    await contactService.updateCustomData(id, { birthday: '2000-01-01' });
    delete inCloud().customData.birthday; // the cloud never had it
    cloud.remove(id);
  });

  it('comes back only with what the user edits, in one request', async () => {
    await editTags(contactService, { id, contactInfo }, (tags: string[]) => [...tags, 'VIP']);
    expect(inCloud().customData).toMatchObject({ customTags: ['VIP'], notes: '' });
    expect(cloud.requests.filter(({ method }) => method === 'PATCH')).toHaveLength(2); // with the birthday
    expect(await here()).toMatchObject({ version: inCloud().version, customData: { customTags: ['VIP'], notes: '' } });
    expect((await here()).customData.birthday).toBeUndefined();
    await contactSyncManager.performSync();
    expect((await here()).customData).toMatchObject({ customTags: ['VIP'], notes: '' });
    expect(inCloud().customData).toMatchObject({ customTags: ['VIP'], notes: '' });
  });

  it('does not get its former tags back from an edit that waited, also after a restart', async () => {
    hybridDataProvider.setOnlineStatus(false);
    await contactService.updateCustomData(id, { notes: 'New' });
    await editTags(contactService, { id, contactInfo }, (tags: string[]) => [...tags, 'VIP']);
    await editTags(contactService, { id, contactInfo }, (tags: string[]) => [...tags, 'New']);
    (syncQueue as any).queue = [];
    await syncQueue.rebuildOperationsFromDatabase();
    await reconnect();
    expect(inCloud()).toMatchObject({ deleted: false, customData: { notes: 'New', customTags: ['VIP', 'New'] } });
    expect((await here()).customData).toMatchObject({ notes: 'New', customTags: ['VIP', 'New'] });
  });

  it.each([true, false])('stays deleted when a tag is renamed everywhere, online: %s', async online => {
    hybridDataProvider.setOnlineStatus(online);
    await replaceTag(contactService, 'Old', 'Renamed');
    await reconnect();
    expect(inCloud().deleted).toBe(true);
    await contactSyncManager.performSync();
    expect(await here()).toBeUndefined();
  });

  it('comes back without the renamed tag after an edit offline', async () => {
    hybridDataProvider.setOnlineStatus(false);
    await replaceTag(contactService, 'Old', 'Renamed');
    await contactService.updateCustomData(id, { notes: 'New' });
    await reconnect();
    await contactSyncManager.performSync();
    expect(inCloud()).toMatchObject({ deleted: false, customData: { notes: 'New', customTags: [] } });
    expect((await here()).customData).toMatchObject({ notes: 'New', customTags: [] });
  });

  it.each(['offline', 'Cloud Sync off'])('comes back with all edits around a renamed tag, %s', async state => {
    if (state === 'offline') hybridDataProvider.setOnlineStatus(false);
    else await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await contactService.updateCustomData(id, { notes: 'New' });
    await replaceTag(contactService, 'Old', 'Renamed');
    await contactService.updateCustomData(id, { email: 'a@example.com' });
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await reconnect();
    await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) expect(customData).toMatchObject({ notes: 'New', email: 'a@example.com', customTags: [] });
  });

  it('keeps an edit that is made while it comes back', async () => {
    let answer = () => {};
    const waits = new Promise<void>(resolve => { answer = resolve; });
    let asked = 0;
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      const result = await cloud.request(path, options);
      if (options.method === 'PATCH' && ++asked === 1) await waits;
      return result;
    }) as any);
    const first = editTags(contactService, { id, contactInfo }, (tags: string[]) => [...tags, 'VIP']);
    await vi.waitFor(() => expect(asked).toBe(1));
    hybridDataProvider.setOnlineStatus(false);
    await contactService.updateCustomData(id, { email: 'a@example.com' });
    answer();
    await first;
    expect((await here()).customData).toMatchObject({ email: 'a@example.com', customTags: ['VIP'], notes: '' });
    await reconnect();
    await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) expect(customData).toMatchObject({ email: 'a@example.com', customTags: ['VIP'], notes: '' });
  });
});

describe('a contact that the cloud has', () => {
  beforeEach(() => contactSyncManager.performSync());

  it('gets an edit later that the server refused because of the plan', async () => {
    const refused = new APIError('Upgrade', 402, 'UPGRADE_REQUIRED' as any, { feature: 'cloud_sync' }, false);
    vi.mocked(apiClient.request).mockRejectedValueOnce(refused);
    await contactService.updateCustomData(id, { notes: 'Mine' });
    vi.mocked(apiClient.request).mockRejectedValueOnce(refused);
    await syncQueue.processQueue();
    expect(inCloud().customData.notes).toBe('Old note');
    expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [] });
    await contactSyncManager.performSync();
    expect(inCloud().customData.notes).toBe('Mine');
  });

  it('gets a new name that was read while an edit was sent, and not before the edit has arrived', async () => {
    let arrive!: () => void;
    const sent = new Promise<void>(resolve => { arrive = resolve; });
    vi.mocked(apiClient.request).mockImplementationOnce((async (path: string, options: any) => { await sent; return cloud.request(path, options); }) as any);
    const edit = contactService.updateCustomData(id, { customTags: ['Mine'] });
    await vi.waitFor(() => expect(apiClient.request).toHaveBeenLastCalledWith(expect.stringContaining(encodeURIComponent(id)), expect.objectContaining({ method: 'PATCH' })));
    cloud.requests = [];
    await contactService.syncWhatsAppContacts([{ ...contactInfo, name: 'Ann B' }]);
    await vi.waitFor(() => expect(skippedOf(currentAccount())).toHaveLength(1)); // the upload runs by itself
    await contactSyncManager.performSync();
    expect(cloud.requests.filter(({ method }) => method === 'POST')).toEqual([]);
    arrive();
    await edit;
    await contactSyncManager.performSync();
    for (const contact of [inCloud(), await here()]) expect(contact).toMatchObject({ contactInfo: { name: 'Ann B' }, customData: { customTags: ['Mine'], notes: 'Old note' } });
  });

  it('keeps what this device knows about the chat with such a name, which is not for another WhatsApp number', async () => {
    let arrive!: () => void;
    const sent = new Promise<void>(resolve => { arrive = resolve; });
    vi.mocked(apiClient.request).mockImplementationOnce((async (path: string, options: any) => { await sent; return cloud.request(path, options); }) as any);
    const edit = contactService.updateCustomData(id, { customTags: ['Mine'] });
    await vi.waitFor(() => expect(apiClient.request).toHaveBeenLastCalledWith(expect.stringContaining(encodeURIComponent(id)), expect.objectContaining({ method: 'PATCH' })));
    await contactService.syncWhatsAppContacts([{ ...contactInfo, name: 'Ann B', hasChat: true, pin: false, spam: false, isContactBlocked: false }]);
    await vi.waitFor(() => expect(skippedOf(currentAccount())).toHaveLength(1)); // the upload runs by itself
    arrive();
    await edit;
    const known = { hasChat: true, pin: true, spam: true, isContactBlocked: true, preview: { id: 'm2', t: 2 } };
    await db.contacts.where('id').equals(id).modify(contact => { Object.assign(contact.contactInfo, known); });

    const [first, name] = [getCurrentDatabase().name, { name: 'Ann B' }];
    await initializeDatabase('15550000013@c.us', { skipDefaults: true });
    expect(getCurrentDatabase().name).not.toBe(first);
    await setOwner('10:1');
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await contactSyncManager.performSync();
    expect((await here()).contactInfo).not.toMatchObject(name);
    expect(inCloud().contactInfo).not.toMatchObject(name);

    await initializeDatabase('15550000012@c.us', { skipDefaults: true });
    await contactSyncManager.performSync();
    expect((await here()).contactInfo).toMatchObject({ ...known, ...name });
  });

  it.each([
    ['a third one', 'Ann C', { customTags: ['Mine'] }], ['the first one again', 'Ann', { customTags: ['Mine'] }],
    ['a third one, and nobody has edited the contact', 'Ann C', { lastProfilePictureUpdate: 1 }],
  ])('does not get an older name back if WhatsApp has reported %s since', async (_what, name, change) => {
    let arrive!: () => void;
    const sent = new Promise<void>(resolve => { arrive = resolve; });
    vi.mocked(apiClient.request).mockImplementationOnce((async (path: string, options: any) => { await sent; return cloud.request(path, options); }) as any);
    const edit = contactService.updateCustomData(id, change as any);
    await vi.waitFor(() => expect(apiClient.request).toHaveBeenLastCalledWith(expect.stringContaining(encodeURIComponent(id)), expect.objectContaining({ method: 'PATCH' })));
    await contactService.syncWhatsAppContacts([{ ...contactInfo, name: 'Ann B' }]);
    await vi.waitFor(() => expect(skippedOf(currentAccount())).toHaveLength(1)); // the upload runs by itself
    arrive();
    await edit;
    await contactService.syncWhatsAppContacts([{ ...contactInfo, name }]);
    await contactSyncManager.performSync();
    await contactSyncManager.performSync();
    for (const contact of [inCloud(), await here()]) expect(contact).toMatchObject({ contactInfo: { name }, customData: change });
  });

  it.each(['offline', 'online'])('gets a new name from WhatsApp that was read while an edit waited %s', async state => {
    if (state === 'offline') hybridDataProvider.setOnlineStatus(false);
    else vi.mocked(apiClient.request).mockRejectedValueOnce(new APIError('Bad gateway', 502, 502, null, false));
    await contactService.updateCustomData(id, { customTags: ['Mine'] });
    await contactService.syncWhatsAppContacts([{ ...contactInfo, name: 'Ann B' }]);
    await reconnect();
    await contactSyncManager.performSync();
    await contactSyncManager.performSync();
    expect(inCloud()).toMatchObject({ contactInfo: { name: 'Ann B' }, customData: { customTags: ['Mine'] } });
    expect(await here()).toMatchObject({ contactInfo: { name: 'Ann B' }, customData: { customTags: ['Mine'] } });
  });

  it.each(['online', 'Cloud Sync off'])('is not replaced by a sync while an edit waits that was made %s', async state => {
    let connected = false;
    if (state !== 'online') await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      if (options?.method === 'PATCH' && !connected) throw new APIError('Bad gateway', 502, 502, null, false);
      return cloud.request(path, options);
    }) as any);
    cloud.edit(id, { email: 'portal@example.com', customTags: ['Old', 'Portal'] });
    for (const notes of ['M', 'Mi', 'Min', 'Mine']) await contactService.updateCustomData(id, { notes });
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await contactSyncManager.performSync();
    await contactService.syncWhatsAppContacts([{ ...contactInfo, name: 'Ann B' }]);
    expect(inCloud().customData).toMatchObject({ email: 'portal@example.com', customTags: ['Old', 'Portal'], notes: 'Old note' });
    connected = true;
    await syncQueue.processQueue();
    await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) {
      expect(customData).toMatchObject({ email: 'portal@example.com', customTags: ['Old', 'Portal'], notes: 'Mine' });
    }
  });

  it('gets the edits that were made while Cloud Sync was off, also when another one follows', async () => {
    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await contactService.updateCustomData(id, { notes: 'Mi' });
    await contactService.updateCustomData(id, { notes: 'Mine' });
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await contactService.updateCustomData(id, { email: 'a@example.com' });
    await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) expect(customData).toMatchObject({ email: 'a@example.com', notes: 'Mine' });
  });

  it('gets the edits that waited when the plan stopped including Cloud Sync', async () => {
    hybridDataProvider.setOnlineStatus(false);
    await contactService.updateCustomData(id, { notes: 'Mine' });
    vi.mocked(planAllowsCloudWrite).mockReturnValue(false);
    await reconnect();
    expect(cloud.requests.filter(({ method }) => method === 'PATCH')).toEqual([]);
    vi.mocked(planAllowsCloudWrite).mockReturnValue(true);
    cloud.edit(id, { email: 'portal@example.com' });
    await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) expect(customData).toMatchObject({ email: 'portal@example.com', notes: 'Mine' });
  });

  it('does not make the sync upload all others while its edit cannot be sent', async () => {
    await contactService.create({ id: 'other@c.us', contactInfo: { ...contactInfo, id: 'other@c.us' }, customData: DefaultCustomData() });
    await contactSyncManager.performSync();
    let connected = false;
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      if (options?.method === 'PATCH' && !connected) throw new APIError('Bad gateway', 502, 502, null, false);
      return cloud.request(path, options);
    }) as any);
    await new Promise(resolve => setTimeout(resolve, 5));
    await contactService.updateCustomData(id, { notes: 'Mine' });
    cloud.edit(id, { email: 'portal@example.com' });
    await contactSyncManager.performSync();
    cloud.requests = [];
    await contactSyncManager.performSync();
    expect(cloud.requests.filter(({ method }) => method === 'POST')).toEqual([]);
    connected = true;
    await syncQueue.processQueue();
    await contactSyncManager.performSync();
    expect(cloud.requests.filter(({ method }) => method === 'POST').flatMap(({ body }) => body.contacts.map((contact: any) => contact.id))).toEqual([id]);
    expect((await here()).customData).toMatchObject({ email: 'portal@example.com', notes: 'Mine' });
  });

  it('sends nothing with a sync before the blocked contacts are known', async () => {
    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await contactService.updateCustomData(id, { notes: 'Mine' });
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    vi.mocked(refreshBlockedContacts).mockResolvedValueOnce(false);
    cloud.requests = [];
    await contactSyncManager.performSync();
    expect(cloud.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
    expect((await here()).customData.notes).toBe('Mine');
    await contactSyncManager.performSync();
    expect(inCloud().customData.notes).toBe('Mine');
  });

  it.each(['Cloud Sync off', 'signed out'])('keeps its content when it is deleted here and WhatsApp reports it again, %s', async state => {
    if (state === 'signed out') signedIn = false;
    else await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await contactService.updateCustomData(id, { notes: 'Mine' });
    await editTags(contactService, { id, contactInfo }, (tags: string[]) => [...tags, 'VIP']);
    await contactService.delete(id);
    await contactService.syncWhatsAppContacts([contactInfo]);
    signedIn = true;
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    for (let round = 0; round < 2; round += 1) await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) expect(customData).toMatchObject({ notes: 'Old note', customTags: ['Old'] });
  });

  it.each(['offline', 'Cloud Sync off'])('gets what was typed when it was added by hand, also after WhatsApp reported it, %s', async state => {
    await dbUtils.deleteContact(id);
    if (state === 'offline') hybridDataProvider.setOnlineStatus(false);
    else await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await contactService.create({ id, contactInfo: { ...contactInfo, isManual: true }, customData: { ...DefaultCustomData(), notes: 'Mine' } });
    await dbUtils.syncWhatsAppContacts([contactInfo]);
    expect((await here()).contactInfo.isManual).toBeUndefined();
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await reconnect();
    await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) expect(customData).toMatchObject({ notes: 'Mine', customTags: ['Old'] });
  });

  it('gets the edits from before and after signing out, and keeps those of the portal', async () => {
    hybridDataProvider.setOnlineStatus(false);
    await contactService.updateCustomData(id, { notes: 'M' });
    signedIn = false;
    for (const notes of ['Mi', 'Mine']) await contactService.updateCustomData(id, { notes, linkId: 'mine' });
    cloud.edit(id, { email: 'portal@example.com', customTags: ['Old', 'Portal'] });
    signedIn = true;
    await reconnect();
    await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) {
      expect(customData).toMatchObject({ notes: 'Mine', linkId: 'mine', email: 'portal@example.com', customTags: ['Old', 'Portal'] });
    }
  });

  it('gets an edit made while signed out', async () => {
    signedIn = false;
    await contactService.updateCustomData(id, { notes: 'Mine' });
    expect(await db.syncQueue.toArray()).toMatchObject([{ account: '10:1' }]);
    signedIn = true;
    await contactSyncManager.performSync();
    expect(inCloud().customData.notes).toBe('Mine');
  });

  it('gets an edit later that is made here while another account signs in', async () => {
    workspace = 20;
    cloud.requests = [];
    await contactService.updateCustomData(id, { notes: 'Mine' });
    await syncQueue.processQueue();
    expect(cloud.requests).toEqual([]);
    expect(await db.syncQueue.toArray()).toMatchObject([{ account: '10:1' }]);
    workspace = 10;
    await syncQueue.processQueue();
    expect(inCloud().customData.notes).toBe('Mine');
  });

  it.each(['at once', 'from the queue'])('does not get an edit again that failed while the contact was deleted, sent %s', async how => {
    let fail = () => {};
    const waits = new Promise<void>((_, reject) => { fail = () => reject(new APIError('Bad gateway', 502, 502, null, false)); });
    let asked = false;
    if (how === 'from the queue') {
      hybridDataProvider.setOnlineStatus(false);
      await contactService.updateCustomData(id, { notes: 'Mine' });
      (hybridDataProvider as any).isOnline = true; // without sending at once
    }
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      if (options?.method !== 'PATCH' || asked) return cloud.request(path, options);
      asked = true;
      await waits;
    }) as any);
    const sent = how === 'at once' ? contactService.updateCustomData(id, { notes: 'Mine' }) : syncQueue.processQueue();
    await vi.waitFor(() => expect(asked).toBe(true));
    // This deletion is only for this device, and WhatsApp adds the contact again.
    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await contactService.delete(id);
    await contactService.syncWhatsAppContacts([contactInfo]);
    fail();
    await sent;
    expect(await db.syncQueue.count()).toBe(0);
    expect(syncQueue.getQueueSize()).toBe(0);
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    for (let round = 0; round < 2; round += 1) await contactSyncManager.performSync();
    for (const { customData } of [inCloud(), await here()]) expect(customData.notes).toBe('Old note');
  });

  it('saves an edit that did not fit in the queue with the next edit, and by itself after a while', async () => {
    hybridDataProvider.setOnlineStatus(false);
    const add = vi.spyOn(getCurrentDatabase().syncQueue, 'add');
    add.mockRejectedValueOnce(new Error('No space'));
    await contactService.updateCustomData(id, { notes: 'One' });
    await dbUtils.putContact({ id: 'space@c.us', contactInfo: { ...contactInfo, id: 'space@c.us' }, customData: old } as any);
    // Again no space for the first one, but for the second one.
    add.mockRejectedValueOnce(new Error('No space'));
    await contactService.updateCustomData('space@c.us', { notes: 'Two' });
    expect(await db.syncQueue.toArray()).toMatchObject([{ entityId: 'space@c.us' }]);
    await contactService.updateCustomData('space@c.us', { email: 'a@example.com' });
    expect((await db.syncQueue.toArray()).map(({ entityId }) => entityId).sort()).toEqual([id, 'space@c.us']);

    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any); // the timer sends nothing
    await db.syncQueue.clear();
    (syncQueue as any).queue = [];
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      syncQueue.setProcessInterval(30_000);
      add.mockRejectedValueOnce(new Error('No space'));
      await contactService.updateCustomData(id, { notes: 'Three' });
      add.mockRejectedValueOnce(new Error('No space'));
      (syncQueue as any).queue.push({ ...(syncQueue as any).queue[0], id: 'later', entityId: 'later@c.us', unsaved: () => {} });
      expect(await db.syncQueue.count()).toBe(0);
      vi.advanceTimersByTime(30_000);
      await vi.waitFor(async () => expect((await db.syncQueue.toArray()).map(item => item.id)).toEqual(['later']));
      vi.advanceTimersByTime(30_000);
      await vi.waitFor(async () => expect(await db.syncQueue.count()).toBe(2));
    } finally {
      vi.useRealTimers();
      syncQueue.setProcessInterval(30_000);
    }
  });

  it('waits for its own sign-in when the workspace changes during a request', async () => {
    vi.mocked(apiClient.request).mockImplementationOnce((async () => {
      workspace = 20;
      throw new APIError('Bad gateway', 502, 502, null, false);
    }) as any);
    await contactService.updateCustomData(id, { notes: 'Mine' });
    cloud.requests = [];
    await syncQueue.processQueue();
    expect(cloud.requests).toEqual([]);
    workspace = 10;
    await syncQueue.processQueue();
    expect(inCloud().customData.notes).toBe('Mine');
  });

  it('gets an edit after a restart that could not be saved in the queue at first', async () => {
    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    vi.spyOn(getCurrentDatabase().syncQueue, 'add').mockRejectedValueOnce(new Error('No space'));
    await contactService.updateCustomData(id, { notes: 'Mine' });
    expect(await db.syncQueue.count()).toBe(0);
    await (syncQueue as any).saveUnsaved();
    expect(await db.syncQueue.count()).toBe(1);
    (syncQueue as any).queue = [];
    await syncQueue.rebuildOperationsFromDatabase();
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await contactSyncManager.performSync();
    expect(inCloud().customData.notes).toBe('Mine');
  });

  it('keeps an edit with the WhatsApp number that it was made for', async () => {
    const first = getCurrentDatabase();
    const other = '15550000013@c.us';
    vi.mocked(apiClient.request).mockImplementationOnce((async () => {
      await initializeDatabase(other, { skipDefaults: true });
      throw new APIError('Bad gateway', 502, 502, null, false);
    }) as any);
    await contactService.updateCustomData(id, { notes: 'Mine' });
    expect(await getCurrentDatabase().syncQueue.count()).toBe(0);
    expect(await first.syncQueue.toArray()).toMatchObject([{ entityId: id, payload: { payload: { notes: 'Mine' } } }]);
    switchUserDatabase('15550000012@c.us');
    await syncQueue.processQueue();
    expect(inCloud().customData.notes).toBe('Mine');
  });

  it.each([['+1 555-000-0011', 'Ann'], ['15550000011', 'Ann'], ['Anna 2', 'Anna 2']])('added by hand as %s is called %s', async (name, expected) => {
    await dbUtils.deleteContact(id);
    await contactService.create({ id, contactInfo: { ...contactInfo, name, formattedName: name, isManual: true }, customData: { isActive: true } as any });
    for (let round = 0; round < 2; round += 1) await contactSyncManager.performSync();
    expect(inCloud().contactInfo.name).toBe(expected);
    expect((await here()).contactInfo.name).toBe(expected);
  });

  it('that an edit brings back does not take over how far another device has got with its messages', async () => {
    cloud.edit(id, { lastSyncedCloudMessageId: 'elsewhere' });
    cloud.remove(id);
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      const result: any = await cloud.request(path, options);
      if (result.data?.restored) result.data.customData.lastSyncedCloudMessageId = 'elsewhere';
      return result;
    }) as any);
    await contactService.updateCustomData(id, { notes: 'New' });
    expect((await here()).customData.lastSyncedCloudMessageId).not.toBe('elsewhere');
  });

  it('keeps how far this device has got with its messages, and tells the open page about the new notes', async () => {
    const changed = vi.fn();
    window.addEventListener(CONTACTS_CHANGED_EVENT, changed);
    await contactService.updateCustomData(id, { lastStatsMessageId: 'here', lastSyncedMessageTimestamp: 30 } as any);
    await contactSyncManager.performSync();
    expect(changed).not.toHaveBeenCalled();
    cloud.edit(id, { notes: 'Portal', lastStatsMessageId: 'elsewhere', lastSyncedMessageTimestamp: 10, lastSyncedCloudMessageId: 'elsewhere' });
    await contactSyncManager.performSync();
    expect((await here()).customData).toMatchObject({ notes: 'Portal', lastStatsMessageId: 'here', lastSyncedMessageTimestamp: 30 });
    expect((await here()).customData).not.toHaveProperty('lastSyncedCloudMessageId', 'elsewhere');
    expect(changed).toHaveBeenCalledOnce();
    window.removeEventListener(CONTACTS_CHANGED_EVENT, changed);
  });

  it('that the sync deletes while a tag is renamed everywhere does not come back', async () => {
    const list = await contactService.list();
    vi.spyOn(contactService, 'list').mockResolvedValue(list);
    cloud.remove(id);
    await contactSyncManager.performSync();
    await replaceTag(contactService, 'Old', 'Renamed');
    expect(await here()).toBeUndefined();
    expect(inCloud().deleted).toBe(true);
  });

  it('stays when the user wants to add it again', async () => {
    await contactService.refresh(id);
    expect((await contactService.get(id))!.customData.notes).toBe('Old note');
  });
});

it('a contact that the cloud never had stays with its notes when the user wants to add it again', async () => {
  cloud.contacts.clear();
  await dbUtils.addContact({ id, contactInfo, customData: old } as any);
  await contactService.refresh(id);
  expect((await contactService.get(id))!.customData.notes).toBe('Old note');
  expect(inCloud().customData.notes).toBe('Old note');
});

it('a change that fails late is joined to the next newer one that waits', async () => {
  await contactSyncManager.performSync();
  let fail: (() => void) | undefined;
  vi.mocked(apiClient.request).mockImplementationOnce((() => new Promise((_resolve, reject) => {
    fail = () => reject(new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false));
  })) as any);
  const sending = contactService.updateCustomData(id, { linkId: 'first' });
  await vi.waitFor(() => expect(fail).toBeDefined());
  hybridDataProvider.setOnlineStatus(false);
  await contactService.updateCustomData(id, { notes: 'second' });
  await contactService.syncWhatsAppContacts([{ ...contactInfo, name: 'Ann B' }]);
  await contactService.updateCustomData(id, { website: 'third' } as any);
  fail!();
  await sending;
  const fields = (await db.syncQueue.orderBy('timestamp').toArray()).map(({ payload }) => Object.keys(payload.payload ?? {}));
  expect(fields).toEqual([['linkId', 'notes'], [], ['website']]);
});

it.each([
  ['removed', [], ['Old']],
  ['added', ['Old', 'New'], ['Old']],
])('a tag that is %s, and changed back while that request fails late, is as it was', async (_change, first, last) => {
  await contactSyncManager.performSync();
  let fail: (() => void) | undefined;
  vi.mocked(apiClient.request).mockImplementationOnce((async (path: string, options: any) => {
    await cloud.request(path, options); // it arrives, but its answer does not
    return new Promise((_resolve, reject) => { fail = () => reject(new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false)); });
  }) as any);
  const sending = contactService.updateCustomData(id, { customTags: first });
  await vi.waitFor(() => expect(fail).toBeDefined());
  expect(inCloud().customData.customTags).toEqual(first);
  hybridDataProvider.setOnlineStatus(false);
  await contactService.updateCustomData(id, { customTags: last });
  fail!();
  await sending;
  expect(await db.syncQueue.count()).toBe(1);
  await reconnect(); // before a sync, which could hide it by sending the whole contact
  expect(inCloud().customData.customTags).toEqual(last);
  await contactSyncManager.performSync();
  expect((await here()).customData.customTags).toEqual(last);
});

describe('two windows with the same database', () => {
  /** The other window, which knows the changes that waited when it was opened. */
  let other: typeof syncQueue;
  let answer: (() => void) | undefined;
  let fails = false;
  const otherWindow = async () => {
    other = new (syncQueue.constructor as new () => typeof syncQueue)();
    other.stopPeriodicProcessing();
    await other.getUnsynced();
  };
  /** The other window sends, and its request has arrived in the cloud but is not answered yet. */
  const otherSends = async () => {
    answer = undefined;
    vi.mocked(apiClient.request).mockImplementationOnce((async (...args: [string, any]) => {
      const result = fails ? undefined : await cloud.request(...args);
      await new Promise<void>(resolve => { answer = resolve; });
      if (fails) throw new APIError('Later', 500, 500, null, false);
      return result;
    }) as any);
    const sending = other.processQueue();
    await vi.waitFor(() => expect(answer).toBeDefined());
    return async () => { answer!(); await sending; };
  };
  const nothingWaits = async () => {
    await syncQueue.processQueue();
    await other.processQueue();
    expect(await db.syncQueue.count()).toBe(0);
    expect(syncQueue.getQueueSize()).toBe(0);
    expect(other.getQueueSize()).toBe(0);
  };

  beforeEach(async () => {
    fails = false;
    await contactSyncManager.performSync();
    hybridDataProvider.setOnlineStatus(false);
    await contactService.updateCustomData(id, { notes: 'One' });
    await otherWindow();
  });

  it('a change that is made while the other window sends an older one arrives', async () => {
    const finish = await otherSends();
    await contactService.updateCustomData(id, { notes: 'Two' });
    await finish();
    expect(inCloud().customData.notes).toBe('Two');
    hybridDataProvider.setOnlineStatus(true);
    await nothingWaits();
    expect(inCloud().customData).toMatchObject({ notes: 'Two', customTags: ['Old'] });
  });

  it('another field that was changed before the other window sends arrives too', async () => {
    await contactService.updateCustomData(id, { linkId: 'mine' });
    await other.processQueue();
    expect(inCloud().customData).toMatchObject({ notes: 'One', linkId: 'mine' });
    await nothingWaits();
  });

  it('a change that is made while the request of the other window fails is not lost', async () => {
    fails = true;
    const finish = await otherSends();
    await contactService.updateCustomData(id, { linkId: 'mine' });
    await finish();
    expect(await db.syncQueue.toArray()).toMatchObject([{ retryCount: 1, payload: { payload: { notes: 'One', linkId: 'mine' } } }]);
    await nothingWaits();
    expect(inCloud().customData).toMatchObject({ notes: 'One', linkId: 'mine' });
  });

  it('a change that is made after the other window has sent the older one waits by itself', async () => {
    await other.processQueue();
    await contactService.updateCustomData(id, { linkId: 'mine' });
    expect(await db.syncQueue.toArray()).toMatchObject([{ payload: { payload: { linkId: 'mine' } } }]);
    hybridDataProvider.setOnlineStatus(true);
    await nothingWaits();
    expect(inCloud().customData).toMatchObject({ notes: 'One', linkId: 'mine' });
  });

  it('changes of both windows arrive', async () => {
    // What the other window does with a change that waits.
    await (other as any).addToQueue({ id: 'other', operationType: 'update', entityType: 'contact', entityId: id, timestamp: Date.now(), operation: async () => {} },
      { id, payload: { linkId: 'other' }, former: { version: 5, customTags: ['Old'] } });
    await db.contacts.update(id, { 'customData.linkId': 'other' } as any);
    await contactService.updateCustomData(id, { website: 'mine' } as any);
    hybridDataProvider.setOnlineStatus(true);
    await nothingWaits();
    expect(inCloud().customData).toMatchObject({ notes: 'One', linkId: 'other', website: 'mine' });
  });

  it('a contact that is deleted while the other window sends its change stays deleted', async () => {
    const finish = await otherSends();
    await contactService.delete(id);
    await finish();
    hybridDataProvider.setOnlineStatus(true);
    await nothingWaits();
    expect(inCloud().deleted).toBe(true);
    expect(await here()).toBeUndefined();
  });

  const sentEdits = () => cloud.requests.filter(({ method }) => method === 'PATCH').map(({ body }) => body.customData);
  const setTags = (tags: string[]) => editTags(contactService, { id, contactInfo }, () => tags);

  it('a change that another window joined is sent with the first request', async () => {
    await contactService.updateCustomData(id, { linkId: 'mine' });
    await other.processQueue();
    expect(sentEdits()).toEqual([{ notes: 'One', linkId: 'mine' }]);
    await nothingWaits();
  });

  it.each([
    ['removed', ['Old', 'A'], ['Old']],
    ['added again', [], ['Old']],
  ])('a tag is %s although the other window has just sent the opposite', async (_name, first, last) => {
    await setTags(first);
    const finish = await otherSends();
    await setTags(last);
    await finish();
    hybridDataProvider.setOnlineStatus(true);
    await nothingWaits();
    expect(inCloud().customData).toMatchObject({ notes: 'One', customTags: last });
  });

  it('a tag is removed although the answer to the request that added it was lost', async () => {
    await setTags(['Old', 'A']);
    vi.mocked(apiClient.request).mockImplementationOnce((async (...args: [string, any]) => {
      await cloud.request(...args);
      throw new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false);
    }) as any);
    await syncQueue.processQueue();
    expect(inCloud().customData.customTags).toEqual(['Old', 'A']);
    await setTags(['Old']);
    hybridDataProvider.setOnlineStatus(true);
    await nothingWaits();
    expect(inCloud().customData.customTags).toEqual(['Old']);
  });

  it('changes that both windows join at the same moment arrive', async () => {
    const join = (queue: typeof syncQueue, field: string) => queue.addToQueue(
      { id: field, operationType: 'update', entityType: 'contact', entityId: id, timestamp: Date.now(), operation: async () => {} },
      { id, payload: { [field]: 'new' }, former: { version: 5, customTags: ['Old'] } });
    await db.contacts.update(id, { 'customData.linkId': 'new', 'customData.website': 'new' } as any);
    await Promise.all([join(syncQueue, 'linkId'), join(other, 'website')]);
    hybridDataProvider.setOnlineStatus(true);
    await nothingWaits();
    expect(inCloud().customData).toMatchObject({ notes: 'One', linkId: 'new', website: 'new' });
  });

  it.each([['refuses', 400], ['does not know', 404]])('a change is still sent that was joined while the cloud %s the older one', async (_name, status) => {
    let refuse: (() => void) | undefined;
    vi.mocked(apiClient.request).mockImplementationOnce((() => new Promise((_resolve, reject) => {
      refuse = () => reject(new APIError('No', status, status, null, false));
    })) as any);
    const sending = other.processQueue();
    await vi.waitFor(() => expect(refuse).toBeDefined());
    await contactService.updateCustomData(id, { notes: 'Two' });
    refuse!();
    await sending;
    await nothingWaits();
    expect(inCloud().customData.notes).toBe('Two');
  });

  it('a refused change that was sent again and changed in the other window is not dismissed here', async () => {
    vi.mocked(apiClient.request).mockRejectedValueOnce(new APIError('No', 400, 400, null, false));
    await syncQueue.processQueue();
    await otherWindow();
    const [item] = (other as any).queue;
    await (other as any).resume([item]);
    await syncQueue.dismissRefused();
    expect(await db.syncQueue.count()).toBe(1);
    await nothingWaits();
    expect(inCloud().customData.notes).toBe('One');
  });
});

describe('an edit of a contact when the queue cannot be written', () => {
  beforeEach(async () => {
    await contactSyncManager.performSync();
    hybridDataProvider.setOnlineStatus(false);
  });
  const arrives = async (fields: object) => {
    await reconnect();
    expect(inCloud().customData).toMatchObject(fields);
    expect(syncQueue.getQueueSize()).toBe(0);
    expect(await db.syncQueue.count()).toBe(0);
  };

  it('arrives with the one that waits already', async () => {
    await contactService.updateCustomData(id, { notes: 'Mine' });
    vi.spyOn(db.syncQueue, 'update').mockRejectedValueOnce(new Error('Disk full'));
    await contactService.updateCustomData(id, { email: 'mine@example.com' });
    await arrives({ notes: 'Mine', email: 'mine@example.com' });
  });

  it('arrives when it is made while the one before it is being saved after all', async () => {
    const add = db.syncQueue.add.bind(db.syncQueue);
    const saving = vi.spyOn(db.syncQueue, 'add').mockRejectedValueOnce(new Error('Disk full'));
    await contactService.updateCustomData(id, { notes: 'Mine' });
    let save: (() => void) | undefined;
    saving.mockImplementationOnce(((row: any) => new Promise((resolve, reject) => { save = () => { add(row).then(resolve, reject); }; })) as any);
    const saved = (syncQueue as any).saveUnsaved();
    await vi.waitFor(() => expect(save).toBeDefined());
    const edit = contactService.updateCustomData(id, { email: 'mine@example.com' });
    await vi.waitFor(async () => expect((await here()).customData.email).toBe('mine@example.com'));
    await new Promise(resolve => setTimeout(resolve, 20));
    save!();
    await Promise.all([saved, edit]);
    // Also after a restart.
    (syncQueue as any).queue = [];
    await syncQueue.rebuildOperationsFromDatabase();
    await arrives({ notes: 'Mine', email: 'mine@example.com' });
  });
});

it('while Cloud Sync is off, the edit of a contact and the deletion of a file wait, the deletion of a contact does not', async () => {
  await contactSyncManager.performSync();
  await db.media.put({ id: 'm1', url: 'https://files/photo', name: 'photo' } as any);
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
  const waiting = async () => (await db.syncQueue.orderBy('timestamp').toArray()).map(({ operationType, entityType }) => `${operationType} ${entityType}`);
  await contactService.updateCustomData(id, { notes: 'Mine' });
  await hybridDataProvider.media.delete('m1');
  expect(await waiting()).toEqual(['update contact', 'delete media']);
  await contactService.delete(id);
  expect(await waiting()).toEqual(['delete media']);
});

describe('what this device knows about a contact', () => {
  const info = async () => (await here()).contactInfo as any;
  const add = (more: object) => db.contacts.add({ id, contactInfo: { ...contactInfo, ...more }, customData: old, version: 1 } as any);

  it('stays when the cloud sends the contact without it', async () => {
    const chat = { hasChat: true, pin: true, spam: false, preview: { id: 'm', t: 9, body: 'Hi' } };
    await add({ ...chat, isManual: true });
    Object.assign(inCloud().contactInfo, { hasChat: false, pin: false, isManual: false, preview: null, name: 'Portal' });
    await contactSyncManager.performSync();
    expect(await info()).toMatchObject({ ...chat, isManual: true, name: 'Portal' });
  });

  it('a chat that was deleted here does not come back', async () => {
    await add({ hasChat: false, preview: null });
    Object.assign(inCloud().contactInfo, { hasChat: true, preview: { id: 'm', t: 9 } });
    await contactSyncManager.performSync();
    expect(await info()).toMatchObject({ hasChat: false, preview: null });
  });

  it('a contact that was added by hand is marked in the cloud, and there it stays when a device without the mark syncs', async () => {
    await add({ hasChat: false });
    await contactService.create({ id, contactInfo: { ...contactInfo, name: 'Anna', isManual: true } } as any);
    expect(inCloud().contactInfo).toMatchObject({ name: 'Anna', isManual: true });
    await db.contacts.update(id, { contactInfo: { ...contactInfo, isManual: false, hasChat: false }, version: 5, updatedAt: new Date(Date.now() + 1000) } as any);
    await contactSyncManager.performSync();
    expect(inCloud().contactInfo.isManual).toBe(true);
    // Although the version is the same.
    expect((await info()).isManual).toBe(true);
  });
});
