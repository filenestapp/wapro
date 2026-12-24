import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import { contactService } from '../../src/services/contactService';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { contactSyncManager } from '../../src/services/sync/contactSyncManager';
import * as deletedHere from '../../src/services/sync/deletedHere';
import { whatsappService } from '../../src/services/whatsapp';
import { closeAllDatabases, db, dbUtils, switchUserDatabase } from '../../src/utils/database';

vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }));

const id = 'a@c.us';
const send = (type: string, payload: any) => whatsappService.handleMessage(new MessageEvent('message', { source: window, data: { type, payload } }));
const receive = (timestamp: number) =>
  send('NEW_MESSAGE_EVENT', { blocked: false, message: { id: `m${timestamp}`, chatId: id, timestamp, body: `text ${timestamp}`, type: 'chat' } });
const contact = async () => (await db.contacts.get(id))!;
const lastSync = () => dbUtils.getSetting('cloudContactsLastSync', null);

/** What the server answers to the upload. */
let conflicts: any[];
let uploaded: any[];
const inCloud = (fields: any = {}) => ({
  id, version: 6, updatedAt: '2026-12-24T00:00:00Z', deleted: false,
  contactInfo: { id, name: 'Ann', preview: { id: 'm10', t: 10 } }, customData: { customTags: ['Portal'], notes: 'By the team', lastMessageTimestamp: 10 }, isActive: true,
  ...fields,
});

beforeEach(async () => {
  conflicts = [];
  uploaded = [];
  switchUserDatabase('portal-contact-edits');
  await Promise.all([db.contacts.clear(), db.settings.clear(), db.syncQueue.clear()]);
  await db.contacts.add({
    id, version: 5, contactInfo: { id, name: 'Ann', preview: { id: 'm10', t: 10 } }, customData: { customTags: ['Old'], notes: '', functions: ['reply'] },
  } as any);
  vi.spyOn(chatListSyncManager, 'uploadMessage').mockResolvedValue(true);
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, options: any = {}) => {
    if (options.method !== 'POST') return { code: 0, data: { contacts: [] } };
    uploaded.push(...options.body.contacts);
    return { code: 0, data: { synced: [], conflicts } };
  }) as any);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await closeAllDatabases();
});

describe('the version of a contact', () => {
  it('stays with new messages, which are uploaded all the same', async () => {
    await contactSyncManager.performSync();
    uploaded = [];
    await new Promise(resolve => setTimeout(resolve, 5));
    await receive(20);
    await receive(30);
    await contactService.updateCustomData(id, { customTags: ['Old'], profilePicThumb: 'x' }); // the same tags
    expect((await contact()).version).toBe(5);
    await contactSyncManager.performSync();
    expect(uploaded).toEqual([expect.objectContaining({ id, version: 5 })]);
    expect(uploaded[0].payload.contactInfo.preview.id).toBe('m30');
  });

  it('rises with an edit of the user', async () => {
    await contactService.updateCustomData(id, { notes: 'Mine' });
    expect((await contact()).version).toBe(6);
    await contactService.updateCustomData(id, { customTags: ['Old', 'New'] });
    expect((await contact()).version).toBe(7);
  });
});

describe('a contact that was changed in the portal', () => {
  it('replaces the tags and notes here, but not a newer message', async () => {
    await receive(20);
    conflicts = [inCloud()];
    await contactSyncManager.performSync();
    expect(await contact()).toMatchObject({
      version: 6,
      contactInfo: { preview: { id: 'm20', body: 'text 20' } },
      customData: { customTags: ['Portal'], notes: 'By the team', functions: ['reply'], lastMessage: { id: 'm20' }, lastMessageTimestamp: 20 },
    });
  });

  it('leaves the device when it was deleted, also after a new message', async () => {
    await receive(20);
    conflicts = [inCloud({ deleted: true })];
    await contactSyncManager.performSync();
    expect(await contact()).toBeUndefined();
  });

  it('waits for an edit of this device that is still on its way', async () => {
    const waits = vi.spyOn(deletedHere, 'changeWaits').mockResolvedValue(true);
    conflicts = [inCloud({ deleted: true })];
    await contactSyncManager.performSync();
    expect((await contact()).customData.customTags).toEqual(['Old']);
    // The next sync asks for this contact again, but not for all others.
    expect(await lastSync()).not.toBeNull();
    waits.mockResolvedValue(false);
    uploaded = [];
    await contactSyncManager.performSync();
    expect(uploaded.map(({ id }) => id)).toEqual([id]);
    expect(await contact()).toBeUndefined();
  });
});

it('what WhatsApp reports about a contact is sent without the tags and notes of this device', async () => {
  const update = vi.spyOn(contactService, 'update').mockResolvedValue(undefined);
  await send('UPDATE_LABEL_EVENT', { chat: { id }, ids: [id], labels: [], type: 'add' });
  await send('PRESENCE_CHANGE_EVENT', { id: { _serialized: id }, isOnline: true });
  expect(update.mock.calls.map(([, customData]) => customData)).toEqual([{}, {}]);
});
