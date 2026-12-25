import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAProService } from '../../content/services/WAProService';
import { apiClient, APIError } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { localDataProvider } from '../../src/services/dataProviders/localProvider';
import { remoteDataProvider } from '../../src/services/dataProviders/remoteProvider';
import { contactSyncManager } from '../../src/services/sync/contactSyncManager';
import { contactService } from '../../src/services/contactService';
import { whatsappService } from '../../src/services/whatsapp';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { refreshBlockedContacts } from '../../src/services/sync/blockedContacts';
import { closeAllDatabases, db, dbUtils, getCurrentDatabase, switchUserDatabase } from '../../src/utils/database';
import { groupSyncKey, noteChoicesFailed, noteChoicesRead } from '../../src/utils/groupSync';

const id = 'a@c.us';
const receive = (timestamp: number, blocked: boolean | null = false) => whatsappService.handleMessage(new MessageEvent('message', {
  source: window,
  data: { type: 'NEW_MESSAGE_EVENT', payload: { blocked, message: { id: `m${timestamp}`, chatId: id, timestamp, body: `text ${timestamp}`, type: 'chat' } } },
}));
const contactInfo = async (): Promise<any> => (await db.contacts.get(id))!.contactInfo;

let blockedIds: any = null; // null: WhatsApp does not say
let isSure = true;

beforeEach(async () => {
  blockedIds = null;
  isSure = true;
  vi.spyOn(whatsappService, 'requestContent').mockImplementation(async () => blockedIds && { ids: blockedIds, isSure });
  switchUserDatabase('contact-preview');
  await db.contacts.clear();
  await db.settings.clear();
  await db.chatLastMessages.clear();
  await db.contacts.add({ id, contactInfo: { id, name: 'Old name', preview: { id: 'm10', t: 10 } }, customData: {} } as any);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await closeAllDatabases();
});

it('a new message updates the chat preview on this device at once', async () => {
  const upload = vi.spyOn(chatListSyncManager, 'uploadMessage').mockResolvedValue(true);
  // The contact changes after the message handler has read it.
  const get = contactService.get;
  vi.spyOn(contactService, 'get').mockImplementationOnce(async contactId => {
    const contact = await get(contactId);
    await db.contacts.update(id, { 'contactInfo.name': 'New name' } as any);
    return contact;
  });
  await receive(20);
  expect(await contactInfo()).toEqual({
    id, name: 'New name', hasChat: true, isContactBlocked: false, preview: { id: 'm20', t: 20, body: 'text 20', type: 'chat' },
  });
  expect(upload).toHaveBeenCalledWith(id, expect.objectContaining({ id: 'm20' }));
  expect((await db.chatLastMessages.get(id))?.lastMessageId).toBe('m20');

  await receive(15); // a late one
  expect((await contactInfo()).preview.id).toBe('m20');
});

it('a message of a blocked contact is not uploaded, nor its text with the contact', async () => {
  const upload = vi.spyOn(chatListSyncManager, 'uploadMessage').mockResolvedValue(true);
  const update = vi.spyOn(contactService, 'update');
  await receive(20, true);
  expect(upload).not.toHaveBeenCalled();
  expect(await contactInfo()).toMatchObject({ isContactBlocked: true, preview: { body: 'text 20' } });

  const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
  await remoteDataProvider.contacts.update(...update.mock.calls[0] as [string, any, any]);
  const contact = (await db.contacts.get(id))!;
  await remoteDataProvider.contacts.update(id, contact.customData); // what a new tag or a CSV import sends
  await remoteDataProvider.contacts.syncWhatsAppContacts([contact.contactInfo]);
  blockedIds = [id];
  await contactSyncManager.performSync();
  const sent = request.mock.calls.map(([, options]) => JSON.stringify(options?.body ?? ''));
  expect(sent.filter(body => body.includes('"m20"'))).toHaveLength(5);
  expect(sent.join()).not.toContain('text 20');

  await receive(21, null); // WhatsApp does not say
  expect(upload).not.toHaveBeenCalled();
  expect((await contactInfo()).isContactBlocked).toBe(true);
  await receive(22); // the user has unblocked the contact
  expect(upload).toHaveBeenCalledOnce();
  expect((await contactInfo()).isContactBlocked).toBe(false);
});

it('the cloud gets the text of a group with the contact only while the group is switched on', async () => {
  const group = '1@g.us';
  const contact = {
    id: group, contactInfo: { id: group, name: 'Team', isGroup: true, preview: { id: 'm20', t: 20, body: 'text 20', type: 'chat' } },
    customData: { lastMessage: { id: 'm20', body: 'text 20', type: 'chat' }, lastMessageTimestamp: 20 },
  } as any;
  await db.contacts.clear();
  await db.contacts.add(contact);
  const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
  const send = async () => {
    request.mockClear();
    await remoteDataProvider.contacts.create(contact);
    await remoteDataProvider.contacts.update(group, { ...contact.customData }, contact.contactInfo);
    await remoteDataProvider.contacts.syncWhatsAppContacts([contact.contactInfo]);
    await (contactSyncManager as any).push([contact]);
    return request.mock.calls.map(([, options]) => JSON.stringify(options?.body ?? '')).filter(body => body.includes('"m20"'));
  };
  const withoutText = await send();
  expect(withoutText).toHaveLength(4);
  expect(withoutText.join()).not.toContain('text 20');
  expect((await db.contacts.get(group))!.contactInfo.preview.body).toBe('text 20'); // it stays here

  await dbUtils.setSetting(groupSyncKey(group), { on: true, since: 20 });
  noteChoicesFailed();
  expect((await send()).join()).not.toContain('text 20'); // the choices of other devices could not be read
  noteChoicesRead(getCurrentDatabase());
  for (const body of await send()) expect(body).toContain('text 20');
  await dbUtils.setSetting(groupSyncKey(group), { on: true, since: 21 }); // the message is from before
  expect((await send()).join()).not.toContain('text 20');
  await dbUtils.setSetting(groupSyncKey(group), { on: false });
  expect((await send()).join()).not.toContain('text 20');
});

it('a message that the server does not have is not noted as uploaded', async () => {
  vi.spyOn(chatListSyncManager, 'uploadMessage').mockResolvedValue(false);
  await receive(20);
  expect((await contactInfo()).preview.id).toBe('m20');
  expect(await db.chatLastMessages.get(id)).toBeUndefined();
});

describe('whether a contact is blocked', () => {
  const setBlocked = async (blocked: boolean) => {
    await dbUtils.saveBlockedContacts(blocked ? [id] : []);
  };
  const isBlocked = async () => (await contactInfo()).isContactBlocked;

  it('comes from WhatsApp, and stays when WhatsApp does not say', async () => {
    blockedIds = [id];
    await refreshBlockedContacts();
    expect(await isBlocked()).toBe(true);
    for (const answer of [null, 'x', []]) {
      blockedIds = answer; // the last one may still be loading
      isSure = false;
      await refreshBlockedContacts();
      await dbUtils.syncWhatsAppContacts([{ id, name: 'New name', isContactBlocked: undefined } as any]);
      expect(await contactInfo()).toMatchObject({ name: 'New name', isContactBlocked: true });
    }
    blockedIds = [];
    isSure = true;
    await db.contacts.update(id, { updatedAt: new Date(0) });
    const { version } = (await db.contacts.get(id))!;
    await refreshBlockedContacts();
    expect(await isBlocked()).toBe(false);
    const { updatedAt } = (await db.contacts.get(id))!;
    expect(updatedAt!.getTime()).toBeGreaterThan(0); // goes to the cloud with the next sync
    await refreshBlockedContacts(); // no change, so nothing new to sync
    expect(await db.contacts.get(id)).toMatchObject({ version, updatedAt });
  });

  it('is not saved to another account that is opened meanwhile', async () => {
    vi.mocked(whatsappService.requestContent).mockImplementation(async () => {
      switchUserDatabase('contact-preview-2');
      await db.contacts.put({ id, contactInfo: { id }, customData: {} } as any);
      return { ids: [id], isSure };
    });
    expect(await refreshBlockedContacts()).toBe(false);
    expect(await isBlocked()).toBeUndefined();
  });

  it('does not count as read for an account that is opened while it is saved', async () => {
    blockedIds = [id];
    const onSave = () => { vi.spyOn(authService, 'getState').mockReturnValue({ userId: 99 } as any); };
    db.contacts.hook('updating', onSave);
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
    expect(await refreshBlockedContacts()).toBe(false);
    db.contacts.hook('updating').unsubscribe(onSave);
    expect(await isBlocked()).toBe(true);
    expect(await dbUtils.getSetting('blockedContactsRead', null)).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('holds back uploads until it is read once, but not longer than an hour', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
    expect(await refreshBlockedContacts()).toBe(false);
    expect(await contactSyncManager.performSync()).toEqual({ status: 'skipped' });
    expect(request.mock.calls.map(([, options]) => options?.method)).toEqual([undefined]); // only the download
    now.mockReturnValue(1_800_000_000_000 + 3_599_999);
    expect(await refreshBlockedContacts()).toBe(false);
    now.mockReturnValue(1_800_000_000_000 + 3_600_000);
    expect(await refreshBlockedContacts()).toBe(true);

    await db.settings.clear();
    blockedIds = [];
    isSure = false; // nobody is saved as blocked, so an empty list is good enough
    expect(await refreshBlockedContacts()).toBe(true);
    blockedIds = null;
    expect(await refreshBlockedContacts()).toBe(true); // it has been read before
  });

  it('goes to the cloud once when it changes', async () => {
    const request = vi.spyOn(apiClient, 'request').mockImplementation(async (_path, options: any) => ({ code: 0, data: { synced: (options?.body as any)?.contacts } } as any));
    const pushed = async () => {
      request.mockClear();
      await new Promise(resolve => setTimeout(resolve, 5)); // changes are found by their time
      await contactSyncManager.performSync();
      return request.mock.calls.flatMap(([, options]: any) => options?.body?.contacts ?? []).map((contact: any) => contact.payload.contactInfo.isContactBlocked);
    };
    blockedIds = [];
    await pushed();
    expect(await pushed()).toEqual([]);
    blockedIds = [id];
    expect(await pushed()).toEqual([true]);
    expect(await pushed()).toEqual([]);
    blockedIds = [];
    expect(await pushed()).toEqual([false]);
    expect(await pushed()).toEqual([]);
  });

  it('removes the text that the cloud already has, once, and again after a failure', async () => {
    await db.contacts.update(id, { customData: { lastMessage: { id: 'm20', body: 'text 20' } }, 'contactInfo.preview': { id: 'm20', t: 20, body: 'text 20' } } as any);
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
    const sent = async () => {
      request.mockClear();
      await refreshBlockedContacts();
      return request.mock.calls.map(([path, options]) => [options?.method, path, options?.body]);
    };
    const patch = ['PATCH', `/user/contacts/${encodeURIComponent(id)}`, {
      contactInfo: { isContactBlocked: true, preview: { id: 'm20', t: 20, body: '' } }, customData: { lastMessage: { id: 'm20', body: '' } },
    }];
    blockedIds = [];
    expect(await sent()).toEqual([]);
    blockedIds = [id];
    request.mockRejectedValueOnce(new APIError('down', 503, 503, undefined, false));
    expect(await sent()).toEqual([patch]);
    expect(await sent()).toEqual([patch]);
    expect(await sent()).toEqual([]);
    // The cloud has a newer version than this device after that, so the text also comes back this way.
    const back = ['PATCH', patch[1], {
      contactInfo: { isContactBlocked: false, preview: { id: 'm20', t: 20, body: 'text 20' } }, customData: { lastMessage: { id: 'm20', body: 'text 20' } },
    }];
    blockedIds = [];
    request.mockRejectedValueOnce(new APIError('down', 503, 503, undefined, false));
    expect(await sent()).toEqual([back]);
    expect(await sent()).toEqual([back]);
    expect(await sent()).toEqual([]);
    blockedIds = [id];
    request.mockRejectedValueOnce(new APIError('no answer', 0, 0, undefined, false)); // the cloud may have it
    expect(await sent()).toEqual([patch]);
    blockedIds = [];
    expect(await sent()).toEqual([back]);
    blockedIds = [id];
    expect(await sent()).toEqual([patch]);
    blockedIds = [];
    request.mockRejectedValueOnce(new APIError('no answer', 0, 0, undefined, false)); // the cloud may have the text again
    expect(await sent()).toEqual([back]);
    blockedIds = [id];
    expect(await sent()).toEqual([patch]);
    blockedIds = [];
    await sent();
    blockedIds = [id];
    request.mockRejectedValueOnce(new APIError('not there', 404, 404, undefined, false));
    expect(await sent()).toEqual([patch]);
    expect(await sent()).toEqual([]);
    const state = vi.spyOn(authService, 'getState').mockReturnValue({ userId: 99 } as any); // another account has its own copy
    expect(await sent()).toEqual([patch]);
    expect(await sent()).toEqual([]);
    state.mockRestore();
    expect(await sent()).toEqual([]);
    expect((await contactInfo()).preview.body).toBe('text 20');
  });

  it('sends no contacts when the account changes while it is read', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
    vi.mocked(whatsappService.requestContent).mockImplementation(async () => {
      vi.spyOn(authService, 'getState').mockReturnValue({ userId: 99 } as any);
      return { ids: [id], isSure };
    });
    expect(await contactSyncManager.performSync()).toEqual({ status: 'skipped' });
    expect(request).not.toHaveBeenCalled();
    expect(await isBlocked()).toBeUndefined();
  });

  it('is read before a change is sent, but not for the account that is opened meanwhile', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
    const get = vi.spyOn(localDataProvider.contacts, 'get');
    const info: any = { id };
    for (const send of [
      () => remoteDataProvider.contacts.update(id, {}, info),
      () => remoteDataProvider.contacts.create({ id, contactInfo: info }),
    ]) {
      let state: any;
      get.mockImplementationOnce(async () => {
        state = vi.spyOn(authService, 'getState').mockReturnValue({ userId: 99 } as any);
        return null;
      });
      await expect(send()).rejects.toThrow('The account changed');
      state.mockRestore();
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('comes from another device while this one does not know', async () => {
    await dbUtils.setSetting('blockedContactsRead', { isRead: true });
    vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: { contacts: [{ id, version: 100, contactInfo: { id, isContactBlocked: true } }] } } as any);
    await contactSyncManager.performSync();
    expect(await isBlocked()).toBe(true);
  });

  it('is read before the contacts are sent', async () => {
    blockedIds = [id];
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
    await contactSyncManager.performSync();
    const [contact] = request.mock.calls.flatMap(([, options]: any) => options?.body?.contacts ?? []);
    expect(contact.payload.contactInfo.isContactBlocked).toBe(true);
  });

  it('and the text on this device are not replaced by what another device sent', async () => {
    await receive(20);
    await setBlocked(true);
    const remote = (messageId: string, version: number) => ({
      id, version, contactInfo: { id, name: 'Remote', isContactBlocked: false, preview: { id: messageId, t: 20, body: '' } },
      customData: { lastMessage: { id: messageId, body: '' } },
    });
    vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: { contacts: [remote('m20', 100)] } } as any);
    await contactSyncManager.performSync();
    expect(await db.contacts.get(id)).toMatchObject({
      contactInfo: { name: 'Remote', isContactBlocked: true, preview: { body: 'text 20' } }, customData: { lastMessage: { body: 'text 20' } },
    });
    vi.mocked(apiClient.request).mockResolvedValue({ code: 0, data: { contacts: [remote('m21', 200)] } } as any);
    await contactSyncManager.performSync();
    expect((await contactInfo()).preview).toMatchObject({ id: 'm21', body: '' });
  });

  it('counts when a change that has waited is sent', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
    const info: any = { id, isContactBlocked: false, preview: { id: 'm20', t: 20, body: 'text 20' } };
    const customData: any = { lastMessage: { id: 'm20', body: 'text 20' } };
    const { contacts } = remoteDataProvider;
    const send = async () => {
      request.mockClear();
      await contacts.create({ id, contactInfo: info, customData });
      await contacts.update(id, customData, info);
      await contacts.syncWhatsAppContacts([info]);
      return request.mock.calls.map(([, options]) => JSON.stringify(options?.body));
    };
    await db.contacts.update(id, { customData });
    await setBlocked(true);
    for (const body of await send()) {
      expect(body).toContain('"isContactBlocked":true');
      expect(body).not.toContain('text 20');
    }
    await setBlocked(false);
    info.isContactBlocked = true;
    for (const body of await send()) {
      expect(body).toContain('"isContactBlocked":false');
      expect(body).toContain('text 20');
    }
  });
});

it('holds back uploads after an import before the block list is loaded, if a contact itself says that it is blocked', async () => {
  const blockedId = '9@lid';
  const service = new (WAProService as any)();
  service.mainReadySince = Date.now() - 20_000; // long enough for an empty list, but not to be sure
  vi.stubGlobal('WPP', {
    blocklist: { all: () => [] },
    contact: { list: async () => [{ id: { _serialized: blockedId, user: '9', server: 'lid' }, isContactBlocked: true, isUser: () => true, isGroup: () => false }] },
    chat: { list: async () => [] },
  });
  try {
    await dbUtils.syncWhatsAppContacts(await service.getAllContacts());
    vi.mocked(whatsappService.requestContent).mockImplementation(() => service.getBlockedContacts());
    expect(await refreshBlockedContacts()).toBe(false);
    expect((await db.contacts.get(blockedId))!.contactInfo.isContactBlocked).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('stays blocked if WhatsApp cannot say it of this contact now', async () => {
  const other = 'b@c.us';
  await db.contacts.update(id, { 'contactInfo.isContactBlocked': true } as any);
  await db.contacts.add({ id: other, contactInfo: { id: other, isContactBlocked: true }, customData: {} } as any);
  vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any);
  vi.mocked(whatsappService.requestContent).mockResolvedValue({ ids: [], isSure: true, unsure: [id] });
  await refreshBlockedContacts();
  expect((await contactInfo()).isContactBlocked).toBe(true);
  expect((await db.contacts.get(other))!.contactInfo.isContactBlocked).toBe(false);
});

describe('a new message of a person without a contact under this ID', () => {
  const number = '5@c.us';
  const receiveFrom = (chatId: string, waContact: any) => {
    vi.spyOn(whatsappService, 'getContact').mockResolvedValue(waContact);
    return whatsappService.handleMessage(new MessageEvent('message', {
      source: window,
      data: { type: 'NEW_MESSAGE_EVENT', payload: { blocked: false, message: { id: 'm1', chatId, timestamp: 20, body: 'Hello', type: 'chat' } } },
    }));
  };
  beforeEach(async () => {
    await db.contacts.add({ id: number, contactInfo: { id: number, name: 'Ann', phone: '5', duplicateIds: ['7@lid', '8@lid'] }, customData: { notes: 'Ann' } } as any);
  });

  it('goes to the contact with the phone number that WhatsApp gives, which then lists only this ID', async () => {
    const update = vi.spyOn(contactService, 'update').mockResolvedValue();
    await receiveFrom('9@lid', { id: '9@lid', phone: '5', formattedPhone: '+5' });
    expect(update).toHaveBeenCalledWith(number, {}, expect.objectContaining({ duplicateIds: ['9@lid'] }));
    expect(await db.contacts.get('9@lid')).toBeUndefined();
  });

  it('gets a contact of its own if it is no hidden ID', async () => {
    await receiveFrom('3@newsletter', { id: '3@newsletter', phone: '5' });
    expect(await db.contacts.get('3@newsletter')).toBeDefined();
  });

  it('gets a contact of its own if WhatsApp hides the number', async () => {
    const update = vi.spyOn(contactService, 'update').mockResolvedValue();
    // Without a number the phone is the one of the hidden ID, here the same as the number of another person.
    await receiveFrom('5@lid', { id: '5@lid', phone: '5', formattedPhone: '+65 ∙∙∙∙ ∙∙12' });
    expect((await db.contacts.get('5@lid'))!.contactInfo.id).toBe('5@lid');
    expect(update).not.toHaveBeenCalledWith(number, expect.anything(), expect.anything());
  });
});
