import { db, dbUtils } from '../../utils/database';
import type { DbContact, WAContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { APIError } from '../apiClient';
import { currentAccount, watchAccount } from '../currentAccount';
import { remoteDataProvider } from '../dataProviders/remoteProvider';
import { whatsappService } from '../whatsapp';

const ANSWER_WAIT_MS = 20_000;
const MAX_WAIT_MS = 60 * 60_000;
/** Local only: whether this device has ever read the blocked contacts, or since when that fails. */
const BLOCKED_CONTACTS_READ_KEY = 'blockedContactsRead';
/** Local only: for each account the contacts whose message text was removed from the cloud. False: not confirmed yet. */
const BLOCKED_TEXT_REMOVED_KEY = 'blockedContactsTextRemoved';

/**
 * Saves which contacts the user has blocked in WhatsApp. Runs before anything of the chats is uploaded.
 * If WhatsApp does not say, the state saved on this device stays. Returns false if there is none yet: then the
 * upload has to wait, but no longer than an hour.
 */
export async function refreshBlockedContacts(): Promise<boolean> {
  const isSame = watchAccount();
  try {
    const answer = await whatsappService.requestContent('WA_REQUEST', { apiType: 'GET_BLOCKED_CONTACTS' }, ANSWER_WAIT_MS)
      .catch(error => debugLogger.warn('Failed to read the blocked contacts:', error));
    if (!isSame()) return false;
    // An empty list may still be loading, so it does not clear what is saved.
    if (Array.isArray(answer?.ids) && (answer.isSure || !(await dbUtils.hasBlockedContacts()))) {
      await dbUtils.saveBlockedContacts(answer.ids);
      if (!isSame()) return false;
      await dbUtils.setSetting(BLOCKED_CONTACTS_READ_KEY, { isRead: true });
      await updateBlockedText(isSame).catch(error => debugLogger.warn('Failed to update the text of blocked contacts:', error));
      return true;
    }
    const { isRead, failedSince = Date.now() } = (await dbUtils.getSetting(BLOCKED_CONTACTS_READ_KEY, null)) ?? {};
    if (isRead) return true;
    await dbUtils.setSetting(BLOCKED_CONTACTS_READ_KEY, { failedSince });
    return Date.now() - failedSince >= MAX_WAIT_MS;
  } catch (error) {
    debugLogger.warn('Failed to save the blocked contacts:', error);
    return false;
  }
}

/**
 * Removes the last message text that the cloud got before the contact was known as blocked, and puts it back when the
 * contact is not blocked any more. The contact sync cannot do either: these changes raise the version in the cloud only,
 * and the server ignores a contact whose version is not newer. What fails is tried again with the next read.
 */
async function updateBlockedText(isSame: () => boolean): Promise<void> {
  const account = currentAccount();
  const all: Record<string, Record<string, boolean>> = (await dbUtils.getSetting(BLOCKED_TEXT_REMOVED_KEY, null)) ?? {};
  const contacts = await db.contacts.toArray();
  const before = all[account] ?? {};
  const removed: Record<string, boolean> = {};
  const changes: DbContact[] = [];
  for (const contact of contacts) {
    const { id, contactInfo, customData } = contact;
    if (contactInfo?.isContactBlocked ? before[id] || (!contactInfo.preview && !customData?.lastMessage) : !(id in before)) {
      if (before[id]) removed[id] = true;
      continue;
    }
    // Noted before it is sent: the cloud can have the change also when no answer arrives.
    removed[id] = before[id] ?? false;
    changes.push(contact);
  }
  let saved = JSON.stringify(before);
  const save = async () => {
    const next = JSON.stringify(removed);
    if (next === saved || !isSame()) return;
    await dbUtils.setSetting(BLOCKED_TEXT_REMOVED_KEY, { ...all, [account]: removed });
    saved = next;
  };
  await save();
  try {
    for (const { id, contactInfo, customData } of changes) {
      if (!isSame()) return;
      const isContactBlocked = !!contactInfo.isContactBlocked;
      // The provider leaves out the text of a blocked contact.
      await remoteDataProvider.contacts.update(id, { lastMessage: customData?.lastMessage },
        { isContactBlocked, preview: contactInfo.preview } as WAContact)
        .catch(error => { if (!(error instanceof APIError && error.status === 404)) throw error; });
      if (isContactBlocked) removed[id] = true;
      else delete removed[id];
    }
  } finally {
    await save();
  }
}
