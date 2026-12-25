import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError, apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { billingService, planAllowsCloudSync, planAllowsCloudWrite } from '../../src/services/billingService';
import { MAX_DUPLICATES_AT_ONCE, removeDuplicates, withKnownIds, withSureDuplicates } from '../../src/services/contactDuplicates';
import { contactService } from '../../src/services/contactService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { currentAccount } from '../../src/services/currentAccount';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { noteInCloud } from '../../src/services/sync/cloudDeletedContacts';
import { CONTACTS_CHANGED_EVENT, contactSyncManager } from '../../src/services/sync/contactSyncManager';
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database';
import { invalidateContactCache } from '../../src/utils/database/contactCache';
import { DefaultCustomData } from '../../src/utils/functions';
import { ContactCloud } from './contactCloud';

vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: vi.fn(async () => true) }));
vi.mock('../../src/services/billingService', async original => ({ ...(await original() as object), planAllowsCloudWrite: vi.fn(() => true), planAllowsCloudSync: vi.fn(() => true) }));

const phone = '15550000011@c.us';
const hidden = '7000000000011@lid';
let cloud: ContactCloud;

/** What WhatsApp reports for one person with two IDs. */
const report = (id: string, hasChat = false) => ({ id, name: 'Ann', phone: '15550000011', hasChat, duplicateIds: [id === phone ? hidden : phone] }) as any;
const on = (device: 'A' | 'B') => initializeDatabase(device === 'A' ? '15550000101@c.us' : '15550000102@c.us', { skipDefaults: true });
const content = (fields: object) => ({ ...DefaultCustomData(), ...fields });
const inCloud = () => [...cloud.contacts.values()].filter(({ deleted }) => !deleted).map(({ id }) => id);
const here = async () => (await db.contacts.toArray()).map(({ id }) => id);
const addHere = (id: string, fields = {}) => db.contacts.put({ id, contactInfo: { id, name: 'Ann' }, customData: content(fields) } as any);
/** The cloud then also takes this contact for the other ID. */
const listing = (id: string) => ({ contactInfo: { id, name: 'Ann', duplicateIds: [id === phone ? hidden : phone] } });
/** Runs `step` around each request. */
const onRequest = (step: (send: () => Promise<any>, method: string, path: string) => Promise<any>) =>
  vi.mocked(apiClient.request).mockImplementation(((path: string, options: any) => step(() => cloud.request(path, options), options?.method ?? 'GET', path)) as any);
const online = () => onRequest(send => send());
/** The start of the app: the contacts of WhatsApp, and the sync with the cloud. */
const start = async (...reported: any[]) => {
  await contactSyncManager.performSync();
  await contactService.syncWhatsAppContacts(reported);
  await removeDuplicates([]);
  await contactSyncManager.performSync();
};

beforeEach(async () => {
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: 1, isOnline: true, userAuth: { tenant: { id: 10 }, user: { id: 1 } } }) as any);
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any);
  vi.mocked(planAllowsCloudWrite).mockReturnValue(true);
  vi.mocked(planAllowsCloudSync).mockReturnValue(true);
  hybridDataProvider.setOnlineStatus(true);
  hybridDataProvider.setSyncEnabled(true);
  for (const device of ['B', 'A'] as const) {
    await on(device);
    await Promise.all(db.tables.map(table => table.clear()));
    invalidateContactCache();
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
  }
  await syncQueue.clearQueue();
  for (const id of [phone, hidden]) noteInCloud(currentAccount(), id, false);
  cloud = new ContactCloud();
  vi.spyOn(apiClient, 'request').mockImplementation(((...args: [string, any]) => cloud.request(...args)) as any);
});
/** Until nothing that a test has started goes on, like the profile pictures. */
const settle = async () => {
  for (let quiet = 0, count = -1; quiet < 5; count = cloud.requests.length) {
    quiet = cloud.requests.length === count ? quiet + 1 : 0;
    await new Promise(done => setTimeout(done, 10));
  }
};
afterEach(async () => {
  await settle();
  vi.restoreAllMocks();
});
afterAll(() => closeAllDatabases());

describe('one person with two IDs in WhatsApp', () => {
  it('keeps one contact with its content when a chat begins under the other ID, and when that chat is gone', async () => {
    cloud.add(phone, content({ notes: 'Note', customTags: ['VIP'] }));
    await start(report(phone));
    expect([await here(), inCloud()]).toEqual([[phone], [phone]]);

    await start(report(hidden, true));
    expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);

    await start(report(phone));
    expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
    expect(cloud.contacts.get(hidden)!.customData).toMatchObject({ notes: 'Note', customTags: ['VIP'] });
    expect((await db.contacts.get(hidden))!.customData).toMatchObject({ notes: 'Note', customTags: ['VIP'] });
  });

  it('keeps the same contact on two devices of which only one has the chat', async () => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({ customTags: ['VIP'] }));
    await start(report(hidden, true));
    for (const device of ['B', 'A', 'B'] as const) {
      await on(device);
      await start(device === 'A' ? report(hidden, true) : report(phone));
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
    }
    expect(cloud.contacts.get(hidden)!.customData).toMatchObject({ notes: 'Note', customTags: ['VIP'] });
  });

  it('keeps what was entered in both', async () => {
    cloud.add(phone, content({ notes: 'First', customTags: ['A', 'B'], email: 'a@example.com', language: 'en', birthday: '2000-01-01' }));
    cloud.add(hidden, content({ notes: 'Second', customTags: ['B', 'C'], email: 'b@example.com', language: 'es', birthday: '', aiAssistantEnabled: true }));
    await start(report(hidden, true));
    const expected = { customTags: ['B', 'C', 'A'], email: 'b@example.com', language: 'es', birthday: '2000-01-01', aiAssistantEnabled: true };
    for (const { customData } of [cloud.contacts.get(hidden)!, (await db.contacts.get(hidden))!]) {
      expect(customData).toMatchObject(expected);
      expect(customData.notes!.split('\n').sort()).toEqual(['First', 'Second', 'a@example.com'].sort());
    }
    expect(inCloud()).toEqual([hidden]);
  });

  it('brings the contact of the chat back if the cloud has only the other one', async () => {
    cloud.add(hidden, content({ notes: 'Old' }));
    cloud.remove(hidden);
    cloud.add(phone, content({ customTags: ['VIP'] }));
    await start(report(hidden, true));
    expect(inCloud()).toEqual([hidden]);
    expect(cloud.contacts.get(hidden)!.customData).toMatchObject({ customTags: ['VIP'], notes: '' });
  });

  it.each([true, false])('stays deleted if the user deleted it, with a chat: %s', async hasChat => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    cloud.remove(phone);
    cloud.remove(hidden);
    await start(report(hidden, hasChat));
    await start(report(hidden, hasChat));
    expect(inCloud()).toEqual([]);
  });

  describe('while the cloud has only one of them', () => {
    const changes = () => cloud.requests.filter(({ method }) => method !== 'GET');

    it.each([
      ['', {}],
      [' as the cloud has answered', { isActive: true }],
      [' with content that the other one has', { notes: 'Note' }],
    ])('removes the one that WhatsApp does not chat with only here%s', async (_name, fields) => {
      cloud.add(hidden, content({ notes: 'Note' }));
      await addHere(hidden, { notes: 'Note' });
      await addHere(phone, fields);
      await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud(), changes()]).toEqual([[hidden], [hidden], []]);
    });

    it('sends that one first if it has other content, and joins them the next time', async () => {
      cloud.add(hidden, content({ notes: 'Note' }));
      await addHere(hidden, { notes: 'Note' });
      await addHere(phone, { notes: 'New' });
      await removeDuplicates([report(hidden, true)]);
      expect([(await here()).sort(), inCloud().sort()]).toEqual([[phone, hidden].sort(), [phone, hidden].sort()]);
      await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData.notes).toBe('Note\nNew');
    });

    it.each([
      ['', {}],
      [' with other content', { notes: 'New' }],
    ])('keeps that one if there is no chat, and does not bring the other one%s back', async (_name, fields) => {
      cloud.add(phone, content({}));
      cloud.remove(phone);
      cloud.add(hidden, content({ notes: 'Note' }));
      await addHere(hidden, { notes: 'Note' });
      await addHere(phone, fields);
      await removeDuplicates([report(phone)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData.notes).toBe('Note');
    });

    it.each([true, false])('gets the content of the other one that is only here and that it lists, with a chat: %s', async hasChat => {
      cloud.add(hidden, content({ notes: 'Note', customTags: ['A'] }), listing(hidden));
      await addHere(hidden, { notes: 'Note', customTags: ['A'] });
      await addHere(phone, { notes: 'New', customTags: ['B'] });
      await removeDuplicates([hasChat ? report(hidden, true) : report(phone)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData).toMatchObject({ notes: 'Note\nNew', customTags: ['A', 'B'] });
      expect((await db.contacts.get(hidden))!.customData).toMatchObject({ notes: 'Note\nNew', customTags: ['A', 'B'] });
      expect(cloud.contacts.has(phone)).toBe(false);
    });

    it('sends its own content first', async () => {
      cloud.add(hidden, content({}), listing(hidden));
      await addHere(hidden, { notes: 'Own' });
      await addHere(phone, { notes: 'New' });
      await db.contacts.update(hidden, { version: 2 });
      await removeDuplicates([report(hidden, true)]);
      expect((await here()).sort()).toEqual([phone, hidden].sort());
      expect(cloud.contacts.get(hidden)!.customData.notes).toBe('Own');
      await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData.notes).toBe('Own\nNew');
    });

    it('keeps the content of a third contact that lists both', async () => {
      const third = '7000000000012@lid';
      cloud.add(third, content({ notes: 'Third' }), { contactInfo: { id: third, duplicateIds: [phone, hidden] } });
      await addHere(hidden, { notes: 'Note' });
      await addHere(phone, { notes: 'New' });
      for (let round = 0; round < 3; round += 1) await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud().sort()]).toEqual([[hidden], [hidden, third].sort()]);
      expect(cloud.contacts.get(third)!.customData.notes).toBe('Third');
      expect(cloud.contacts.get(hidden)!.customData.notes!.split('\n').sort()).toEqual(['New', 'Note']);
    });

    it.each([true, false])('gets both contents if the cloud has none of them yet, with a chat: %s', async hasChat => {
      for (const [id, notes, version] of [[phone, 'Phone', 1], [hidden, 'Hidden', 3]] as const) {
        await db.contacts.put({ id, ...listing(id), customData: content({ notes, customTags: [notes] }), version } as any);
      }
      const reported = hasChat ? report(hidden, true) : report(phone);
      for (let round = 0; round < 3; round += 1) await start(reported);
      expect([await here(), inCloud()]).toEqual([[reported.id], [reported.id]]);
      const saved = cloud.contacts.get(reported.id)!.customData;
      expect([saved.notes.split('\n').sort(), [...saved.customTags].sort()]).toEqual([['Hidden', 'Phone'], ['Hidden', 'Phone']]);
    });

    it('sends what the contact of the chat has only here, and joins them the next time', async () => {
      cloud.add(phone, content({ notes: 'Note' }));
      await addHere(phone, { notes: 'Note' });
      await addHere(hidden, { notes: 'New' });
      await removeDuplicates([report(hidden, true)]);
      expect((await here()).sort()).toEqual([phone, hidden].sort());
      expect(inCloud()).toEqual([phone, hidden]);
      await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData.notes).toBe('New\nNote');
    });

    it('adds the contact of the chat that the cloud has never had', async () => {
      cloud.add(phone, content({ notes: 'Note' }));
      await addHere(phone, { notes: 'Note' });
      await addHere(hidden);
      await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData.notes).toBe('Note');
    });

    it('keeps it if the other one is gone again right after its content was moved', async () => {
      cloud.add(phone, content({ notes: 'Note' }));
      cloud.add(hidden, content({}));
      await contactSyncManager.performSync();
      vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
        const answer = await cloud.request(path, options);
        if (options?.method === 'PATCH') cloud.remove(hidden);
        return answer;
      }) as any);
      await removeDuplicates([report(hidden, true)]);
      expect(inCloud()).toEqual([phone]);
      expect(await here()).toContain(phone);
    });
  });

  it('keeps both if the content cannot be moved', async () => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      if (options?.method === 'PATCH') throw new APIError('Failed', 500, 500, null, false);
      return cloud.request(path, options);
    }) as any);
    await contactService.syncWhatsAppContacts([report(hidden, true)]);
    await removeDuplicates([]);
    expect(inCloud().sort()).toEqual([phone, hidden].sort());
    expect((await here()).sort()).toEqual([phone, hidden].sort());
  });

  it.each([phone, hidden])('waits for an edit of %s that has not arrived', async edited => {
    cloud.add(phone, content({}));
    cloud.add(hidden, content({}));
    cloud.edit(edited, { notes: 'Old' });
    await contactSyncManager.performSync();
    hybridDataProvider.setOnlineStatus(false);
    await contactService.updateCustomData(edited, { notes: '' });
    hybridDataProvider.setOnlineStatus(true);
    await removeDuplicates([report(hidden, true)]);
    expect((await here()).sort()).toEqual([phone, hidden].sort());
    await syncQueue.processQueue();
    await removeDuplicates([report(hidden, true)]);
    expect(inCloud()).toEqual([hidden]);
    expect(cloud.contacts.get(hidden)!.customData.notes).toBe('');
  });

  it('is there although another device removes the other contact at the same time', async () => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({ customTags: ['VIP'] }));
    await contactSyncManager.performSync();
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      const answer = await cloud.request(path, options);
      if (options?.method === 'DELETE') cloud.remove(hidden);
      return answer;
    }) as any);
    await removeDuplicates([report(hidden, true)]);
    expect(inCloud()).toEqual([hidden]);
    expect(cloud.contacts.get(hidden)!.customData).toMatchObject({ notes: 'Note', customTags: ['VIP'] });
  });

  it('does not get the removed contact back from a sync that has asked before', async () => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    await db.settings.delete('cloudContactsLastSync');
    let answerSync = () => {};
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      const answer = await cloud.request(path, options);
      if (path.startsWith('/user/sync/contacts') && (options?.method ?? 'GET') === 'GET') await new Promise<void>(done => { answerSync = done; });
      return answer;
    }) as any);
    const syncing = contactSyncManager.performSync();
    await vi.waitFor(() => expect(cloud.requests.at(-1)).toMatchObject({ method: 'GET', path: '/user/sync/contacts' }));
    await removeDuplicates([report(hidden, true)]);
    answerSync();
    await syncing;
    expect(await here()).toEqual([hidden]);
  });

  describe('while the cloud takes the other contact for its ID', () => {
    const note = { notes: 'Note', customTags: ['VIP'] };

    it('is added before the other one is removed', async () => {
      cloud.add(phone, content(note), listing(phone));
      await addHere(phone, note);
      await addHere(hidden);
      const left: string[][] = [];
      onRequest(async send => {
        const answer = await send();
        left.push(inCloud());
        return answer;
      });
      await removeDuplicates([report(hidden, true)]);
      expect(left).not.toContainEqual([]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData).toMatchObject(note);
      expect((await db.contacts.get(hidden))!.customData).toMatchObject(note);
    });

    it('is not deleted instead of the other one that is only here', async () => {
      cloud.add(hidden, content(note), listing(hidden));
      await addHere(hidden, note);
      await addHere(phone, note);
      await removeDuplicates([report(hidden, true)]);
      expect(inCloud()).toEqual([hidden]);
      expect(await here()).toContain(hidden);
    });

    it('is added although another device lists the ID again', async () => {
      cloud.add(phone, content(note), listing(phone));
      await addHere(phone, note);
      await addHere(hidden);
      onRequest(async (send, method) => {
        const answer = await send();
        if (method === 'PATCH') cloud.contacts.get(phone)!.contactInfo.duplicateIds = [hidden];
        return answer;
      });
      await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData).toMatchObject(note);
    });

    it('is added although the other one was deleted in the cloud before', async () => {
      cloud.add(phone, content({}));
      cloud.remove(phone);
      await contactSyncManager.performSync();
      cloud.add(phone, content(note), listing(phone));
      await addHere(phone, note);
      await addHere(hidden);
      await removeDuplicates([report(hidden, true)]);
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
    });

    it('is joined later if it has content that the cloud does not have', async () => {
      cloud.add(phone, content(note), listing(phone));
      await addHere(phone, note);
      await addHere(hidden, { notes: 'New' });
      await db.settings.put({ key: 'cloudContactsLastSync', value: new Date(Date.now() + 1000).toISOString() } as any); // no sync sends it
      await removeDuplicates([report(hidden, true)]);
      expect([inCloud(), (await here()).sort()]).toEqual([[phone, hidden], [phone, hidden].sort()]);
      await start(report(hidden, true));
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(cloud.contacts.get(hidden)!.customData.notes!.split('\n').sort()).toEqual(['New', 'Note']);
    });
  });

  it.each([true, false])('gets here what only the cloud has and no sync brings, with the other one in the cloud: %s', async isBoth => {
    const all = { notes: 'Note', customTags: ['VIP'] };
    cloud.add(hidden, content(all), listing(hidden));
    if (isBoth) cloud.add(phone, content(all), listing(phone));
    await addHere(hidden);
    await addHere(phone, all);
    await db.settings.put({ key: 'cloudContactsLastSync', value: new Date(Date.now() + 1000).toISOString() } as any);
    await removeDuplicates([report(hidden, true)]);
    expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
    expect((await db.contacts.get(hidden))!.customData).toMatchObject(all);
  });

  it('stays beside the other one that is only here if its content is gone right after it was moved', async () => {
    cloud.add(hidden, content({}), listing(hidden));
    await addHere(hidden);
    await addHere(phone, { notes: 'Note' });
    let count = 0;
    onRequest(async (send, method) => {
      const answer = await send();
      if (method === 'PATCH') count = 1;
      else if (count && count++ === 1) cloud.edit(hidden, { notes: 'Other' }); // after its content came here
      return answer;
    });
    await removeDuplicates([report(hidden, true)]);
    expect((await here()).sort()).toEqual([phone, hidden].sort());
  });

  describe('in the cloud only as a duplicate that the other one lists', () => {
    beforeEach(async () => {
      cloud.add(hidden, content({ notes: 'Hidden', customTags: ['A'] }), listing(hidden));
      await contactSyncManager.performSync();
      await addHere(phone, { customTags: ['B'] });
    });
    const other = () => cloud.contacts.get(hidden)!;
    const sent = () => cloud.requests.filter(({ method, path }) => method === 'PATCH' && path.includes(encodeURIComponent(phone))).length;

    it.each([true, false])('keeps an edit without changing the other one, made without a connection: %s', async isOffline => {
      hybridDataProvider.setOnlineStatus(!isOffline);
      await contactService.updateCustomData(phone, { notes: 'Phone' });
      hybridDataProvider.setOnlineStatus(true);
      await syncQueue.processQueue();
      expect(other().customData).toMatchObject({ notes: 'Hidden', customTags: ['A'] });
      expect(await db.syncQueue.count()).toBe(0);
      for (let round = 0; round < 2; round += 1) await start(report(hidden, true));
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect([other().customData.notes.split('\n').sort(), [...other().customData.customTags].sort()]).toEqual([['Hidden', 'Phone'], ['A', 'B']]);
    });

    it('is uploaded by the sync although the cloud refused a new message, which is not sent again and again', async () => {
      for (let message = 1; message <= 3; message += 1) await contactService.updateCustomData(phone, { lastMessageTimestamp: message });
      expect(sent()).toBe(1);
      expect(other().customData.lastMessageTimestamp).toBe(0);
      expect(await db.syncQueue.count()).toBe(0);
      await contactSyncManager.performSync();
      expect(cloud.contacts.get(phone)!.customData).toMatchObject({ lastMessageTimestamp: 3, customTags: ['B'] });
      await contactService.updateCustomData(phone, { lastMessageTimestamp: 4 });
      expect(sent()).toBe(2);
      expect(cloud.contacts.get(phone)!.customData.lastMessageTimestamp).toBe(4);
    });

    it('is deleted without the other one', async () => {
      await contactService.delete(phone);
      await contactSyncManager.performSync();
      expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
      expect(await db.syncQueue.count()).toBe(0);
    });

    it('arrives if the user adds it by hand', async () => {
      await db.contacts.delete(phone);
      await contactService.create({ id: phone, contactInfo: { id: phone, name: 'Ann', isManual: true }, customData: content({ notes: 'Typed' }) } as any);
      expect(other().customData.notes).toBe('Hidden');
      await contactSyncManager.performSync();
      expect(cloud.contacts.get(phone)?.customData.notes).toBe('Typed');
    });
  });

  describe('at every step', () => {
    const states: Array<[string, () => void]> = [
      ['both', () => { cloud.add(phone, content({ notes: 'Note' }), listing(phone)); cloud.add(hidden, content({ customTags: ['VIP'] }), listing(hidden)); }],
      ['only the other one', () => cloud.add(phone, content({ notes: 'Note', customTags: ['VIP'] }), listing(phone))],
      ['the one of the chat as deleted', () => {
        cloud.add(phone, content({ notes: 'Note', customTags: ['VIP'] }), listing(phone));
        cloud.add(hidden, content({}));
        cloud.remove(hidden);
      }],
    ];
    const expectAll = () => {
      const left = [...cloud.contacts.values()].filter(({ deleted }) => !deleted).map(({ customData }) => customData);
      expect(left.map(({ notes }) => notes).join('\n')).toContain('Note');
      expect(left.flatMap(({ customTags }) => customTags)).toContain('VIP');
    };
    const prepare = async (add: () => void) => {
      await db.contacts.clear();
      invalidateContactCache();
      cloud = new ContactCloud();
      add();
      online();
      await db.settings.delete('cloudContactsLastSync');
      await contactSyncManager.performSync();
      if (!(await db.contacts.get(hidden))) await addHere(hidden);
    };

    it.each(states)('nothing is lost if the connection ends, and the next start completes it. In the cloud: %s', async (_name, add) => {
      for (const isAnswerLost of [false, true]) {
        for (let steps = 0, ended = true; ended; steps++) {
          await prepare(add);
          let count = 0;
          ended = false;
          onRequest(async send => {
            if (count++ < steps) return send();
            if (isAnswerLost && !ended) await send();
            ended = true;
            throw new APIError('Offline', 0, 0, null, true);
          });
          await removeDuplicates([report(hidden, true)]);
          expectAll();
          online();
          await start(report(hidden, true));
          await start(report(hidden, true));
          expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
          expectAll();
        }
      }
    });

    it.each(states)('nothing is lost if another device keeps the other contact. In the cloud: %s', async (_name, add) => {
      for (let steps = 0, isDone = true; isDone; steps++) {
        await prepare(add);
        let count = 0;
        isDone = false;
        onRequest(async send => {
          const answer = await send();
          if (count++ === steps) {
            isDone = true;
            const [other, own] = [cloud.contacts.get(phone)!, cloud.contacts.get(hidden)];
            if (!other.deleted && own && !own.deleted) {
              const join = (field: string) => [...new Set([...other.customData[field], ...own.customData[field]])];
              cloud.edit(phone, { notes: other.customData.notes || own.customData.notes, customTags: join('customTags') });
              cloud.remove(hidden);
            }
          }
          return answer;
        });
        await removeDuplicates([report(hidden, true)]);
        expectAll();
        online();
        await start(report(hidden, true));
        await start(report(hidden, true));
        expect(inCloud()).toEqual([hidden]);
        expectAll();
      }
    });
  });

  describe.each([true, false])('while it is joined, with the other one in the cloud: %s', isBoth => {
    it.each([
      ['here', phone], ['here', hidden], ['here in a form that was open before', hidden], ['here without a connection', phone], ['here without a connection', hidden],
      ['on another device', phone], ['on another device', hidden],
    ])('keeps an edit that is made %s to %s', async (where, edited) => {
      if (!isBoth && where === 'on another device' && edited === phone) return; // it is only here
      for (let steps = 0, isEdited = true; isEdited; steps += 1) {
        await db.contacts.clear();
        invalidateContactCache();
        cloud = new ContactCloud();
        const other = { notes: 'Note', customTags: ['A'] };
        if (isBoth) cloud.add(phone, content(other), listing(phone));
        cloud.add(hidden, content({ customTags: ['B'] }), listing(hidden));
        online();
        await db.settings.delete('cloudContactsLastSync');
        await contactSyncManager.performSync();
        if (!isBoth) await addHere(phone, other);
        const before = cloud.requests.length;
        const opened = (await db.contacts.get(edited))!;
        const edit = ({ notes, customTags }: any) => ({ notes: [notes, 'Edit'].filter(Boolean).join('\n'), customTags: [...customTags, 'Edit'] });
        isEdited = false;
        let isTooLate = false;
        onRequest(async send => {
          const answer = await send();
          if (!isEdited && cloud.requests.length === before + steps + 1) {
            isEdited = true;
            const local = await db.contacts.get(edited);
            const saved = cloud.contacts.get(edited);
            if (where !== 'on another device' && local) {
              hybridDataProvider.setOnlineStatus(where !== 'here without a connection');
              await contactService.updateCustomData(edited, edit((where.includes('form') ? opened : local).customData));
              hybridDataProvider.setOnlineStatus(true);
            } else if (where === 'on another device' && !saved!.deleted) cloud.edit(edited, edit(saved!.customData));
            else isTooLate = true;
          }
          return answer;
        });
        await removeDuplicates([report(hidden, true)]);
        // The request after the last look at it is already on its way.
        const next = cloud.requests[before + steps + 1]?.method;
        if (where === 'on another device' && (next === 'DELETE' && edited === phone || next === 'PATCH' && edited === hidden)) isTooLate = true;
        // After the other one was removed, the form replaces the content as every edit does.
        const isReplaced = where.includes('form') && cloud.requests.slice(before, before + steps + 1).some(({ method }) => method === 'DELETE');
        online();
        await syncQueue.processQueue();
        for (let round = 0; round < 3; round += 1) await start(report(hidden, true));
        expect(inCloud(), `step ${steps}`).toEqual([hidden]);
        const { notes, customTags } = cloud.contacts.get(hidden)!.customData;
        if (!isReplaced) expect(notes, `step ${steps}`).toContain('Note');
        if (!isReplaced) expect(customTags, `step ${steps}`).toEqual(expect.arrayContaining(['A', 'B']));
        if (isEdited && !isTooLate) expect([notes.includes('Edit'), customTags.includes('Edit')], `step ${steps}`).toEqual([true, true]);
      }
    });
  });

  it.each([
    [['A', 'A'], ['B'], ['A', 'A', 'B']],
    [[], [' VIP ', '', 'VIP'], ['VIP']],
    [['VIP'], [' VIP'], ['VIP']],
  ])('gets the tags that it does not have: %j and %j', async (own, other, expected) => {
    cloud.add(phone, content({ customTags: other }));
    cloud.add(hidden, content({ customTags: own }));
    await start(report(hidden, true));
    expect(inCloud()).toEqual([hidden]);
    expect(cloud.contacts.get(hidden)!.customData.customTags).toEqual(expected);
  });

  it('is added again if it is gone after the other one was removed, although a third one lists its ID', async () => {
    const third = '7000000000012@lid';
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    onRequest(async (send, method) => {
      const answer = await send();
      if (method === 'DELETE') {
        cloud.contacts.delete(hidden);
        cloud.add(third, content({ notes: 'Third' }), { contactInfo: { id: third, duplicateIds: [hidden] } });
      }
      return answer;
    });
    await removeDuplicates([report(hidden, true)]);
    expect(cloud.contacts.get(hidden)?.customData.notes).toBe('Note');
    expect(cloud.contacts.get(third)!.customData.notes).toBe('Third');
  });

  it.each([
    ['of the other one', { customTags: ['VIP'], notes: '' }],
    ['of its own', { customTags: [], notes: 'Note' }],
  ])('stays beside the other one if the content %s is gone right after it was moved', async (_name, changed) => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({ customTags: ['VIP'] }));
    await contactSyncManager.performSync();
    onRequest(async (send, method) => {
      const answer = await send();
      if (method === 'PATCH') cloud.edit(hidden, changed);
      return answer;
    });
    await removeDuplicates([report(hidden, true)]);
    expect(inCloud()).toEqual([phone, hidden]);
  });

  it.each([phone, hidden])('waits for the sync if %s was edited here and the cloud does not know it', async id => {
    cloud.add(phone, content({}));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    await db.contacts.update(id, { 'customData.notes': 'New' } as any);
    await removeDuplicates([report(hidden, true)]);
    expect(inCloud()).toEqual([phone, hidden]);
    await start(report(hidden, true));
    expect(inCloud()).toEqual([hidden]);
    expect(cloud.contacts.get(hidden)!.customData.notes).toBe('New');
  });

  it('is brought back if the other one has no content', async () => {
    cloud.add(phone, content({}));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    cloud.remove(hidden);
    await removeDuplicates([report(hidden, true)]);
    expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
  });

  it.each([
    ['Not VIP, order 20123', 'VIP', 'Not VIP, order 20123\nVIP'],
    ['Not VIP, order 20123', '2012', 'Not VIP, order 20123\n2012'],
    ['One\nTwo', 'Two\n\n One \nThree', 'One\nTwo\nThree'],
    [' One \nTwo', 'One', ' One \nTwo'],
    ['', 'One\n\nTwo', 'One\n\nTwo'],
    ['One\n\nTwo', 'Two\nOne', 'One\n\nTwo'],
  ])('gets the lines of the notes that it does not have: %j and %j', async (own, other, expected) => {
    cloud.add(phone, content({ notes: other }));
    cloud.add(hidden, content({ notes: own }));
    await start(report(hidden, true));
    expect(inCloud()).toEqual([hidden]);
    expect(cloud.contacts.get(hidden)!.customData.notes).toBe(expected);
  });

  it('is left alone if the account changes', async () => {
    for (let steps = 0, isChanged = true; isChanged; steps++) {
      await on('A');
      await db.contacts.clear();
      cloud = new ContactCloud();
      cloud.add(phone, content({ notes: 'Note' }), listing(phone));
      await addHere(phone, { notes: 'Note' });
      await addHere(hidden);
      let count = 0;
      let sent = 0;
      isChanged = false;
      onRequest(async send => {
        if (isChanged) sent += 1;
        const answer = await send();
        if (count++ === steps) {
          isChanged = true;
          await on('B');
        }
        return answer;
      });
      await removeDuplicates([report(hidden, true)]);
      expect(sent).toBe(0);
      if (isChanged) expect(await here()).toEqual([]);
    }
  });

  it.each([
    ['the plan does not include Cloud Sync', (isPaused: boolean) => vi.mocked(planAllowsCloudSync).mockReturnValue(!isPaused)],
    ['the WhatsApp number is not confirmed', (isPaused: boolean) => vi.spyOn(authService, 'isNumberConfirmed').mockReturnValue(!isPaused)],
  ])('is left alone while %s', async (_name, pause) => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    pause(true);
    await removeDuplicates([report(hidden, true)]);
    expect([(await here()).sort(), inCloud()]).toEqual([[phone, hidden].sort(), [phone, hidden]]);
    pause(false);
    await removeDuplicates([report(hidden, true)]);
    expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
  });

  it('is shown as one on an open page', async () => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({}));
    await contactSyncManager.performSync();
    const changed = vi.fn();
    window.addEventListener(CONTACTS_CHANGED_EVENT, changed);
    await removeDuplicates([report(hidden, true)]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect((await db.contacts.get(hidden))!.customData.notes).toBe('Note'); // before the next sync
    await removeDuplicates([report(hidden, true)]);
    window.removeEventListener(CONTACTS_CHANGED_EVENT, changed);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('is joined only on this device while Cloud Sync is off', async () => {
    cloud.add(phone, content({ notes: 'Note' }));
    cloud.add(hidden, content({ customTags: ['VIP'] }));
    await contactSyncManager.performSync();
    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await contactService.syncWhatsAppContacts([report(hidden, true)]);
    await removeDuplicates([]);
    expect(await here()).toEqual([hidden]);
    expect((await db.contacts.get(hidden))!.customData).toMatchObject({ notes: 'Note', customTags: ['VIP'] });
    expect(inCloud().sort()).toEqual([phone, hidden].sort());
    expect(await db.syncQueue.count()).toBe(0);

    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await db.settings.delete('cloudContactsLastSync');
    await start(report(hidden, true));
    expect([await here(), inCloud()]).toEqual([[hidden], [hidden]]);
    expect(cloud.contacts.get(hidden)!.customData).toMatchObject({ notes: 'Note', customTags: ['VIP'] });
  });
});

it('a contact that is here already is taken only if WhatsApp has no chat with the person', () => {
  const known = [{ id: hidden }] as any;
  expect(withKnownIds([report(phone)], known)[0]).toMatchObject({ id: hidden, server: 'lid', duplicateIds: [phone] });
  expect(withKnownIds([report(phone, true)], known)[0].id).toBe(phone);
  expect(withKnownIds([report(phone)], [{ id: phone }, { id: hidden }] as any)[0].id).toBe(phone);
  expect(withKnownIds([report(phone)], [])[0].id).toBe(phone);
});

it('the same duplicate is not saved again at every start', async () => {
  await start(report(hidden, true));
  const local = vi.spyOn(hybridDataProvider.contacts, 'syncWhatsAppContacts');
  await contactService.syncWhatsAppContacts([report(hidden, true)]);
  expect(local).not.toHaveBeenCalled();
  await contactService.syncWhatsAppContacts([{ ...report(hidden, true), duplicateIds: [phone, '7000000000012@lid'] }]);
  expect(local).toHaveBeenCalledTimes(1);
});

describe('lists of duplicates that are not one pair of IDs', () => {
  const others = Array.from({ length: 30 }, (_, i) => `80000000000${100 + i}@lid`);
  const kept = '7000000000099@lid';
  const wrong = { id: kept, name: 'Kim', phone: '7000000000099', hasChat: true, duplicateIds: others } as any;
  const deletions = () => cloud.requests.filter(({ method }) => method === 'DELETE');
  beforeEach(() => {
    for (const id of [kept, ...others]) noteInCloud(currentAccount(), id, false);
    for (const id of others) cloud.add(id, content({ notes: id }));
  });

  it('remove and change nothing', async () => {
    cloud.add(kept, content({ notes: 'Kim' }));
    await start(wrong);
    await start({ ...wrong, duplicateIds: others.slice(0, 1) });
    expect((await here()).sort()).toEqual([kept, ...others].sort());
    expect([inCloud().length, deletions()]).toEqual([31, []]);
    expect(cloud.contacts.get(kept)!.customData.notes).toBe('Kim');
  });

  it('are emptied here and in the cloud if they were saved before', async () => {
    cloud.add(kept, content({ notes: 'Kim' }), { contactInfo: wrong });
    await contactSyncManager.performSync();
    expect((await db.contacts.get(kept))!.contactInfo.duplicateIds).toHaveLength(30);
    // The first contact has no list at all.
    await start({ id: others[0], name: 'Ann' } as any, { ...wrong, duplicateIds: [] });
    await settle();
    expect((await db.contacts.get(kept))!.contactInfo.duplicateIds).toEqual([]);
    expect(cloud.contacts.get(kept)!.contactInfo.duplicateIds).toEqual([]);
    expect([(await here()).length, inCloud().length, deletions()]).toEqual([31, 31, []]);
  });

  it.each([true, false])('are not used in the first import, before the contacts of the cloud are here; one pair of IDs is joined: %s', async isPair => {
    cloud.add(kept, content({ notes: 'Kim' }), { contactInfo: wrong });
    await db.contacts.put({ id: kept, contactInfo: wrong, customData: content({ notes: 'Kim' }), version: 1 } as any);
    for (const id of others) cloud.edit(id, { notes: `${id} again` });
    if (isPair) {
      cloud.add(phone, content({ notes: 'Pair' }));
      await addHere(phone, { notes: 'Pair' });
      cloud.add(hidden, content({}));
      await addHere(hidden);
    }
    const reported = [{ ...wrong, duplicateIds: [] }, ...others.map(id => ({ id, name: 'Ann', duplicateIds: [] })), ...(isPair ? [report(hidden, true)] : [])] as any[];
    await contactService.syncWhatsAppContacts(reported);
    await removeDuplicates([]);
    await settle();
    expect(deletions().map(({ path }) => decodeURIComponent(path.split('/').at(-1)!))).toEqual(isPair ? [phone] : []);
    for (let round = 0; round < 2; round += 1) await start(...reported);
    const expected = [kept, ...others, ...(isPair ? [hidden] : [])].sort();
    expect([(await here()).sort(), inCloud().sort()]).toEqual([expected, expected]);
    for (const id of others) {
      expect([cloud.contacts.get(id)!.customData.notes, (await db.contacts.get(id))!.customData.notes]).toEqual([`${id} again`, `${id} again`]);
    }
    expect(cloud.contacts.get(kept)!.customData.notes).toBe('Kim');
    expect([cloud.contacts.get(kept)!, (await db.contacts.get(kept))!].map(({ contactInfo }) => contactInfo.duplicateIds)).toEqual([[], []]);
    expect(deletions()).toHaveLength(isPair ? 1 : 0);
  });

  it('are checked again right before anything is removed', async () => {
    cloud.add(kept, content({ notes: 'Kim' }));
    await contactSyncManager.performSync();
    for (const duplicateIds of [others.slice(0, 2), others.slice(0, 1)]) await removeDuplicates([{ ...wrong, duplicateIds }]);
    expect([(await here()).length, inCloud().length, deletions()]).toEqual([31, 31, []]);
  });

  it('are not used if an ID is in two of them, or is reported itself', () => {
    const lists = (...contacts: Array<[string, string[]]>) =>
      withSureDuplicates(contacts.map(([id, duplicateIds]) => ({ id, duplicateIds }) as any)).map(({ duplicateIds }) => duplicateIds);
    expect(lists(['1@lid', ['5@c.us']], ['2@lid', ['5@c.us']])).toEqual([[], []]);
    expect(lists(['1@lid', ['5@c.us']], ['5@c.us', []])).toEqual([[], []]);
    expect(lists(['1@lid', ['5@c.us']], ['6@c.us', ['1@lid']])).toEqual([[], []]);
    expect(lists(['1@c.us', ['5@c.us']], ['3@c.us', ['5@lid', '6@lid']])).toEqual([[], []]);
    expect(lists(['1@lid', ['5@c.us']], ['3@c.us', ['5@lid']])).toEqual([['5@c.us'], ['5@lid']]);
  });
});

describe('many duplicates at once', () => {
  it('count only if both contacts are here', async () => {
    const pairs = Array.from({ length: MAX_DUPLICATES_AT_ONCE + 1 }, (_, i) => pair(i));
    for (const [number, hiddenId] of pairs) {
      noteInCloud(currentAccount(), number, false);
      cloud.add(hiddenId, content({}));
      await addHere(hiddenId);
    }
    cloud.add(pairs[0][0], content({}));
    await addHere(pairs[0][0]);
    await removeDuplicates(pairs.map(([number, hiddenId]) => ({ id: hiddenId, hasChat: true, duplicateIds: [number] }) as any));
    expect((await here()).sort()).toEqual(pairs.map(([, hiddenId]) => hiddenId));
  });

  const pair = (i: number) => [`155500001${10 + i}@c.us`, `70000000001${10 + i}@lid`];
  it.each([
    ['are removed up to the limit', MAX_DUPLICATES_AT_ONCE, MAX_DUPLICATES_AT_ONCE],
    ['are all left alone above it', MAX_DUPLICATES_AT_ONCE + 1, 2 * (MAX_DUPLICATES_AT_ONCE + 1)],
  ])('%s', async (_name, count, left) => {
    const pairs = Array.from({ length: count }, (_, i) => pair(i));
    for (const id of pairs.flat()) {
      noteInCloud(currentAccount(), id, false);
      cloud.add(id, content({}));
      await addHere(id);
    }
    await removeDuplicates(pairs.map(([number, hiddenId]) => ({ id: hiddenId, hasChat: true, duplicateIds: [number] }) as any));
    expect([(await here()).length, inCloud().length]).toEqual([left, left]);
  });
});
