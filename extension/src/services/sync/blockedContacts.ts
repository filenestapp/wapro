import { db, dbUtils } from '../../utils/database';
import type { WAContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { APIError } from '../apiClient';
import { currentAccount, watchAccount } from '../currentAccount';
import { remoteDataProvider } from '../dataProviders/remoteProvider';
import { whatsappService } from '../whatsapp';

const ANSWER_WAIT_MS = 20_000;
const MAX_WAIT_MS = 60 * 60_000;
/** Local only: whether this device has ever read the blocked contacts, or since when that fails. */
const BLOCKED_CONTACTS_READ_KEY = 'blockedContactsRead';
/** Local only: the blocked contacts whose message text is not in the cloud any more, for one account. */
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
      await dbUtils.setSetting(BLOCKED_CONTACTS_READ_KEY, { isRead: true });
      await removeBlockedText().catch(error => debugLogger.warn('Failed to remove the text of blocked contacts:', error));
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
 * Removes the last message text that the cloud got before the contact was known as blocked. The contact sync cannot
 * do that: the server ignores a contact whose version is not newer. What fails is tried again with the next read.
 */
async function removeBlockedText(): Promise<void> {
  const isSame = watchAccount();
  const account = currentAccount();
  const blocked = await db.contacts.filter(({ contactInfo }) => !!contactInfo?.isContactBlocked).toArray();
  const saved = await dbUtils.getSetting(BLOCKED_TEXT_REMOVED_KEY, null);
  const known = new Set<string>(saved?.account === account ? saved.ids : []);
  // A contact that is not blocked any more starts again when the user blocks it once more.
  const removed = blocked.map(({ id }) => id).filter(id => known.has(id));
  try {
    for (const { id, contactInfo, customData } of blocked) {
      if (known.has(id) || (!contactInfo.preview && !customData?.lastMessage)) continue;
      if (!isSame()) return;
      // The provider leaves out the text of a blocked contact.
      await remoteDataProvider.contacts.update(id, { lastMessage: customData?.lastMessage },
        { isContactBlocked: true, preview: contactInfo.preview } as WAContact)
        .catch(error => { if (!(error instanceof APIError && error.status === 404)) throw error; });
      removed.push(id);
    }
  } finally {
    if (isSame() && removed.join() !== saved?.ids?.join()) await dbUtils.setSetting(BLOCKED_TEXT_REMOVED_KEY, { account, ids: removed });
  }
}
