import Dexie from 'dexie';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { billingService } from '../../src/services/billingService';
import { setOwner } from '../../src/services/accountDatabase';
import { contactService } from '../../src/services/contactService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { contactSyncManager } from '../../src/services/sync/contactSyncManager';
import { closeAllDatabases, db, dbUtils, getCurrentDatabase, initializeDatabase, switchUserDatabase } from '../../src/utils/database';
import { invalidateContactCache } from '../../src/utils/database/contactCache';
import { DefaultCustomData } from '../../src/utils/functions';
import { editTags } from '../../src/pages/Contacts/utils/editContact';
import { ContactCloud } from './contactCloud';

vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }));

const id = '15550000011@c.us';
const contactInfo = { id, name: 'Ann', isMyContact: true } as any;
let cloud: ContactCloud;
/** Another workspace of the user, with a cloud of its own. */
let otherCloud: ContactCloud;
let workspace = 10;
let signedIn = true;

/** Two devices of the same user. Each has its own database. */
const use = (device: string) => { switchUserDatabase(device); invalidateContactCache(); };
const connect = async (network: typeof networks[number] | 'signed out') => {
  signedIn = network !== 'signed out';
  await dbUtils.setSetting('cloudSyncEnabled', network !== 'Cloud Sync off');
  hybridDataProvider.setOnlineStatus(network !== 'offline');
  if (network === 'online') await syncQueue.processQueue();
};
const sync = async () => {
  await syncQueue.processQueue();
  await contactSyncManager.performSync();
};

/** On the first device, for the other workspace. */
const OTHER = 'first@c.us-20-1';
const devices = [OTHER, 'second@c.us', 'first@c.us'];
let tests = 0;

beforeEach(async () => {
  // fake-indexeddb goes through all former transactions of a database at every new one, so each test would be slower
  // than the one before it.
  if (tests++ % 25 === 0) {
    await closeAllDatabases();
    for (const device of devices) await Dexie.delete(`WAProDatabase-${device}`);
  }
  cloud = new ContactCloud();
  otherCloud = new ContactCloud();
  workspace = 10;
  signedIn = true;
  vi.spyOn(apiClient, 'request').mockImplementation(((...args: [string, any]) => (workspace === 10 ? cloud : otherCloud).request(...args)) as any);
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: signedIn ? 1 : 0, isOnline: true, userAuth: signedIn ? { tenant: { id: workspace }, user: { id: 1, externalId: getCurrentDatabase().name.replace('WAProDatabase-', '') } } : null }) as any);
  vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any);
  hybridDataProvider.setOnlineStatus(true);
  hybridDataProvider.setSyncEnabled(true);
  for (const device of devices) {
    await initializeDatabase(device, { skipDefaults: true });
    invalidateContactCache();
    await Promise.all([db.contacts.clear(), db.settings.clear()]);
    await setOwner(device === OTHER ? '20:1' : '10:1');
    await syncQueue.clearQueue();
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
  }
});
afterEach(async () => {
  vi.restoreAllMocks();
});
afterAll(() => closeAllDatabases());

/** Like the page: starting from the tags that are stored here. */
const tagSteps: Array<(tags: string[]) => string[]> = [tags => [...tags, 'VIP'], tags => tags.filter(tag => tag !== 'Old'), tags => [...tags, 'New']];
const steps = {
  notes: [{ notes: 'M' }, { notes: 'Mi' }, { notes: 'Mine' }],
  message: [1, 2, 3].map(n => ({ lastMessage: { id: `m${n}` }, lastMessageTimestamp: n })),
};
const networks = ['online', 'offline', 'Cloud Sync off'] as const;
const combinations = networks.flatMap(network => (['one', 'several'] as const).flatMap(count =>
  (['nothing', 'an edit', 'a deletion'] as const).flatMap(portal => ([1, 2] as const).flatMap(devices =>
    (['notes', 'tags', 'message'] as const).map(change => ({ network, count, portal, devices, change }))))));

describe('changes on a device and in the portal', () => {
  it.each(combinations)('$network, $count of $change, in the portal $portal, devices: $devices', async ({ network, count, portal, devices, change }) => {
    cloud.add(id, { ...DefaultCustomData(), customTags: ['Old', 'Other'], notes: 'Old note' }, { version: 5 });
    for (const device of ['second@c.us', 'first@c.us']) {
      use(device);
      await sync();
      expect((await db.contacts.get(id))!.customData.notes).toBe('Old note');
    }

    // The device does not know yet what happens in the portal.
    await connect(network);
    const work = async () => {
      if (change === 'tags') {
        for (const step of count === 'one' ? tagSteps.slice(0, 1) : tagSteps) await editTags(contactService, { id, contactInfo }, step);
        return;
      }
      for (const fields of count === 'one' ? steps[change].slice(-1) : steps[change]) {
        await contactService.update(id, fields as any, change === 'message' ? contactInfo : undefined);
      }
    };
    const inPortal = () => {
      if (portal === 'an edit') cloud.edit(id, { notes: 'Portal', email: 'portal@example.com', customTags: ['Old', 'Other', 'Portal'] });
      if (portal === 'a deletion') cloud.remove(id);
    };
    const onSecond = async () => {
      if (devices === 1) return;
      use('second@c.us');
      hybridDataProvider.setOnlineStatus(true);
      await contactService.updateCustomData(id, { birthday: '2000-01-01' });
      await sync();
      use('first@c.us');
    };
    if (network === 'online') { inPortal(); await onSecond(); await work(); }
    else { await work(); inPortal(); await onSecond(); await connect('online'); }

    // Every device syncs until nothing is left to say.
    for (let round = 0; round < 3; round += 1) {
      for (const device of ['first@c.us', 'second@c.us']) { use(device); await sync(); }
    }
    const saved = cloud.contacts.get(id)!;
    const isBack = portal === 'a deletion' && (change !== 'message' || devices === 2);
    expect(saved.deleted).toBe(portal === 'a deletion' && !isBack);

    const former = portal === 'a deletion' ? [] : portal === 'an edit' ? ['Old', 'Other', 'Portal'] : ['Old', 'Other'];
    const tags = change !== 'tags' ? former : count === 'one' ? [...former, 'VIP'] : [...former.filter(tag => tag !== 'Old'), 'VIP', 'New'];
    const expected = {
      notes: change === 'notes' ? 'Mine' : portal === 'nothing' ? 'Old note' : portal === 'an edit' ? 'Portal' : '',
      email: portal === 'an edit' ? 'portal@example.com' : '',
      customTags: tags,
      ...(devices === 2 && { birthday: '2000-01-01' }),
    };
    if (!saved.deleted) expect(saved.customData).toMatchObject(expected);
    use('first@c.us');
    if (!saved.deleted && change === 'message') expect((await db.contacts.get(id))!.customData.lastMessageTimestamp).toBe(3);
    const { version } = saved;
    const count0 = cloud.requests.filter(({ method }) => method === 'PATCH').length;
    for (const device of ['first@c.us', 'second@c.us']) {
      use(device);
      expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [] });
      expect(await db.syncQueue.count()).toBe(0);
      const here = await db.contacts.get(id);
      if (saved.deleted) expect(here).toBeUndefined();
      else expect(here).toMatchObject({ version, customData: expected });
      await sync();
    }
    // The devices do not go on correcting each other.
    expect(cloud.contacts.get(id)!.version).toBe(version);
    expect(cloud.requests.filter(({ method }) => method === 'PATCH')).toHaveLength(count0);
  });

  it.each(networks.flatMap(network => (['missing', 'there', 'deleted'] as const).map(before => ({ network, before }))))(
    'adding a contact by hand: $network, in the cloud $before', async ({ network, before }) => {
      if (before !== 'missing') cloud.add(id, { ...DefaultCustomData(), customTags: ['Portal'], notes: 'Portal', email: 'portal@example.com' }, { version: 5 });
      if (before === 'deleted') cloud.remove(id);
      use('first@c.us');
      await connect(network);
      const typed = { email: '', linkId: '', notes: 'Mine', language: '', customTags: ['VIP'], functions: [], birthday: undefined, isActive: true };
      await contactService.create({ id, contactInfo: { ...contactInfo, name: 'Anna', formattedName: 'Anna', isManual: true }, customData: typed as any });
      await connect('online');
      for (let round = 0; round < 2; round += 1) {
        for (const device of ['first@c.us', 'second@c.us']) { use(device); await sync(); }
      }
      const saved = cloud.contacts.get(id)!;
      const expected = { notes: 'Mine', email: before === 'there' ? 'portal@example.com' : '', customTags: before === 'there' ? ['Portal', 'VIP'] : ['VIP'] };
      expect(saved).toMatchObject({ deleted: false, customData: expected, contactInfo: { name: 'Anna' } });
      for (const device of ['first@c.us', 'second@c.us']) {
        use(device);
        expect(await db.syncQueue.count()).toBe(0);
        const here = await db.contacts.get(id);
        expect(here).toMatchObject({ version: saved.version, contactInfo: { name: 'Anna' }, customData: expected });
      }
    });

  /** The user changes the contact while nothing is sent, does something else in between, and goes on. */
  const pauses = (['offline', 'Cloud Sync off', 'signed out'] as const).flatMap(network => (['nothing', 'an edit', 'a deletion'] as const).flatMap(portal =>
    (['nothing', 'another workspace', 'another number'] as const).flatMap(between => (['notes', 'tags', 'adding by hand'] as const).flatMap(change =>
      (['works', 'fails'] as const).flatMap(queue => (['a sync', 'an edit', ...(between === 'another workspace' ? ['another tag'] as const : [])] as const).flatMap(next =>
        [false, true].map(again => ({ network, portal, between, change, queue, next, again }))))))));

  it.each(pauses)('$network, $change, in the portal $portal, in between $between, saving in the queue $queue, changed again before it is sent: $again, then $next', async ({ network, portal, between, change, queue, next, again }) => {
    const byHand = change === 'adding by hand';
    cloud.add(id, { ...DefaultCustomData(), customTags: ['Old', 'Other'], notes: 'Old note' }, { version: 5 });
    otherCloud.add(id, { ...DefaultCustomData(), customTags: ['There'], notes: 'There', linkId: 'there' }, { version: 50, contactInfo: { id, name: 'There' } });
    use('first@c.us');
    if (!byHand) await sync();

    await connect(network);
    if (queue === 'fails') vi.spyOn(getCurrentDatabase().syncQueue, 'add').mockRejectedValueOnce(new Error('No space'));
    if (change === 'notes') for (const fields of steps.notes) await contactService.update(id, fields as any);
    if (change === 'tags') for (const step of tagSteps) await editTags(contactService, { id, contactInfo }, step);
    if (byHand) {
      await contactService.create({ id, contactInfo: { ...contactInfo, name: 'Anna', formattedName: 'Anna', isManual: true }, customData: { ...DefaultCustomData(), notes: 'Mine', customTags: ['VIP'] } });
    }
    if (portal === 'an edit') cloud.edit(id, { notes: 'Portal', email: 'portal@example.com', customTags: ['Old', 'Other', 'Portal'] });
    if (portal === 'a deletion') cloud.remove(id);

    if (between === 'another workspace') {
      workspace = 20;
      use(OTHER);
      await connect('online');
      for (let round = 0; round < 2; round += 1) await sync();
      expect((await db.contacts.get(id))!.customData).toMatchObject({ notes: 'There', customTags: ['There'] });
      await contactService.updateCustomData(id, { notes: 'New there', website: 'there.example.com' } as any);
      await sync();
      workspace = 10;
      use('first@c.us');
    }
    if (between === 'another number') {
      use('second@c.us');
      await connect('online');
      await sync();
      use('first@c.us');
    }
    if (again) {
      await connect(network);
      if (change === 'tags') await editTags(contactService, { id, contactInfo }, (tags: string[]) => [...tags, 'Again']);
      else await contactService.updateCustomData(id, { notes: 'Again' });
    }

    await connect('online');
    if (next === 'another tag') await editTags(contactService, { id, contactInfo }, (tags: string[]) => [...tags, 'Last']);
    if (next === 'an edit') await contactService.updateCustomData(id, { birthday: '2000-01-01' });
    for (let round = 0; round < 3; round += 1) await sync();

    const former = portal === 'a deletion' ? [] : portal === 'an edit' ? ['Old', 'Other', 'Portal'] : ['Old', 'Other'];
    const expected = {
      notes: change !== 'tags' ? again ? 'Again' : 'Mine' : portal === 'nothing' ? 'Old note' : portal === 'an edit' ? 'Portal' : '',
      email: portal === 'an edit' ? 'portal@example.com' : '',
      linkId: '',
      customTags: [
        ...(change === 'notes' ? former : byHand ? [...former, 'VIP'] : [...former.filter(tag => tag !== 'Old'), 'VIP', 'New']),
        ...(again && change === 'tags' ? ['Again'] : []),
        ...(next === 'another tag' ? ['Last'] : []),
      ],
      ...(next === 'an edit' && { birthday: '2000-01-01' }),
    };
    const saved = cloud.contacts.get(id)!;
    expect(saved).toMatchObject({ deleted: false, customData: expected, contactInfo: { name: byHand ? 'Anna' : 'Ann' } });
    expect(await db.contacts.get(id)).toMatchObject({ version: saved.version, customData: expected });
    expect(saved.customData.website).toBeUndefined();
    expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [] });
    expect(syncQueue.getQueueSize()).toBe(0);

    if (between === 'another workspace') {
      workspace = 20;
      use(OTHER);
      for (let round = 0; round < 2; round += 1) await sync();
      expect(otherCloud.contacts.get(id)).toMatchObject({ contactInfo: { name: 'There' }, customData: { notes: 'New there', customTags: ['There'], email: '' } });
      expect(otherCloud.contacts.get(id)!.customData.birthday).toBeUndefined();
    }
  });

  /** WhatsApp brings a deleted contact back, and the user deletes it again. */
  const states = ['online', 'offline', 'Cloud Sync off', 'signed out'] as const;
  const deletions = states.flatMap(first => states.flatMap(second => (['nothing', 'an edit'] as const).flatMap(before =>
    (['nothing', 'an edit', 'another workspace', 'a restart'] as const).map(between => ({ first, second, before, between })))));

  it.each(deletions)('$before, deleted $first, $between, deleted again $second', async ({ first, second, before, between }) => {
    cloud.add(id, { ...DefaultCustomData(), customTags: ['Old'], notes: 'Old note' }, { version: 5 });
    otherCloud.add(id, { ...DefaultCustomData(), notes: 'There' }, { version: 50 });
    use('first@c.us');
    await sync();
    await connect(first);
    if (before === 'an edit') await contactService.updateCustomData(id, { notes: 'Mine' });
    await contactService.delete(id);
    await contactService.syncWhatsAppContacts([contactInfo]);
    if (between === 'an edit') await contactService.updateCustomData(id, { email: 'a@example.com' });
    if (between === 'another workspace') {
      workspace = 20;
      use(OTHER);
      await connect('online');
      await sync();
      workspace = 10;
      use('first@c.us');
    }
    if (between === 'a restart') {
      (syncQueue as any).queue = [];
      await syncQueue.rebuildOperationsFromDatabase();
    }
    // Not `connect`: it would send what waits.
    signedIn = second !== 'signed out';
    await dbUtils.setSetting('cloudSyncEnabled', second !== 'Cloud Sync off');
    (hybridDataProvider as any).isOnline = second !== 'offline';
    await contactService.delete(id);
    await connect('online');
    for (let round = 0; round < 3; round += 1) await sync();

    // Without Cloud Sync a deletion is only for this device.
    const isSent = (state: typeof states[number]) => state === 'online' || state === 'offline';
    // An edit in between brings it back, if the cloud knows the deletion already.
    const isDeleted = isSent(second) || (isSent(first) && !(first === 'online' && between === 'an edit'));
    expect(cloud.contacts.get(id)!.deleted).toBe(isDeleted);
    expect(otherCloud.contacts.get(id)).toMatchObject({ deleted: false, customData: { notes: 'There' } });
    if (isDeleted) expect(await db.contacts.get(id)).toBeUndefined();
    expect(await db.syncQueue.count()).toBe(0);
  });
});
