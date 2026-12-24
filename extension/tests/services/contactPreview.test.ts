import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { contactService } from '../../src/services/contactService';
import { whatsappService } from '../../src/services/whatsapp';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { closeAllDatabases, db, switchUserDatabase } from '../../src/utils/database';

const id = 'a@c.us';
const receive = (timestamp: number) => whatsappService.handleMessage(new MessageEvent('message', {
  source: window,
  data: { type: 'NEW_MESSAGE_EVENT', payload: { message: { id: `m${timestamp}`, chatId: id, timestamp, body: `text ${timestamp}`, type: 'chat' } } },
}));
const contactInfo = async (): Promise<any> => (await db.contacts.get(id))!.contactInfo;

beforeEach(async () => {
  switchUserDatabase('contact-preview');
  await db.contacts.clear();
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
    id, name: 'New name', hasChat: true, preview: { id: 'm20', t: 20, body: 'text 20', type: 'chat' },
  });
  expect(upload).toHaveBeenCalledWith(id, expect.objectContaining({ id: 'm20' }));
  expect((await db.chatLastMessages.get(id))?.lastMessageId).toBe('m20');

  await receive(15); // a late one
  expect((await contactInfo()).preview.id).toBe('m20');
});

it('a message that the server does not have is not noted as uploaded', async () => {
  vi.spyOn(chatListSyncManager, 'uploadMessage').mockResolvedValue(false);
  await receive(20);
  expect((await contactInfo()).preview.id).toBe('m20');
  expect(await db.chatLastMessages.get(id)).toBeUndefined();
});
