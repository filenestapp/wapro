import type { DbContact, WAContact } from '../types/whatsapp';
import { dbUtils } from '../utils/database';
import { isFilled, personFields } from '../utils/database/hooks';
import { debugLogger } from '../utils/debug';
import { DefaultCustomData } from '../utils/functions';
import { APIError } from './apiClient';
import { currentAccount } from './currentAccount';
import { localDataProvider } from './dataProviders/localProvider';
import { sameAccount } from './dataProviders/ownRequests';
import { remoteDataProvider } from './dataProviders/remoteProvider';
import { CONTACTS_CHANGED_EVENT, contactSyncManager } from './sync/contactSyncManager';
import { changeWaits, deletionStarts } from './sync/deletedHere';
import { isCloudSyncEnabled, isCloudSyncTurnedOn } from './syncTimeManager';

type Content = Record<string, any>;

const sorted = (_: string, value: unknown) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  : value);
const isSame = (a: unknown, b: unknown) => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);

/** What a person has entered. The cloud adds `isActive` to its answers. */
function entered(customData?: object): Content {
  const defaults: Content = DefaultCustomData();
  const content: Content = { ...customData };
  if (content.customTags) content.customTags = [...new Set(content.customTags.map((tag: string) => tag.trim()).filter(Boolean))];
  return Object.fromEntries(personFields(content)
    .filter(field => field !== 'isActive' && isFilled(content[field]) && !isSame(content[field], defaults[field]))
    .map(field => [field, content[field]]));
}

/** `notes` with the lines of `text` that it does not have. */
function withLines(notes: string, text: string): string {
  if (!notes) return text;
  const lines = new Set(notes.split('\n').map(line => line.trim()));
  return [notes, ...text.split('\n').filter(line => line.trim() && !lines.has(line.trim()))].join('\n');
}

/** What `kept` is missing. Text that it has with another value goes to its notes, so that nothing is lost. */
function missingIn(kept: Content, duplicate: Content): Content {
  const missing: Content = {};
  let notes: string = kept.notes ?? '';
  for (const [field, value] of Object.entries(duplicate)) {
    if (field === 'customTags') {
      const tags: string[] = kept.customTags ?? [];
      const others = value.filter((tag: string) => !tags.includes(tag));
      if (others.length > 0) missing.customTags = [...tags, ...others];
    } else if (field !== 'notes' && kept[field] === undefined) {
      missing[field] = value;
    } else if (typeof value === 'string' && field !== 'language' && kept[field] !== value) {
      notes = withLines(notes, value);
    }
  }
  if (notes !== (kept.notes ?? '')) missing.notes = notes;
  return missing;
}

/** If one run would remove more than this, it removes none. */
export const MAX_DUPLICATES_AT_ONCE = 20;

/** A person has one ID with the phone number and one without it. */
const areTwoKinds = (a: string, b: string) => [a, b].map(id => id.split('@')[1]).sort().join() === 'c.us,lid';

/** The contacts without the duplicates that cannot be right: not one pair of IDs, or an ID in two of them. */
export function withSureDuplicates(contacts: WAContact[]): WAContact[] {
  const count = new Map<string, number>();
  for (const { id, duplicateIds } of contacts) {
    for (const each of [id, ...duplicateIds ?? []]) count.set(each, (count.get(each) ?? 0) + 1);
  }
  const isSure = (id: string, others: string[]) =>
    others.length === 1 && areTwoKinds(id, others[0]) && count.get(id) === 1 && count.get(others[0]) === 1;
  // An empty list replaces one that was saved before.
  return contacts.map(contact => ({ ...contact, duplicateIds: isSure(contact.id, contact.duplicateIds ?? []) ? contact.duplicateIds : [] }));
}

/**
 * WhatsApp can report one person with two IDs. The one of the chat is kept. Without a chat it is the one that is here
 * already, which is the same on all devices after a sync. Otherwise devices would remove each other's contact.
 */
export function withKnownIds(contacts: WAContact[], known: DbContact[]): WAContact[] {
  const ids = new Set(known.map(({ id }) => id));
  return contacts.map(contact => {
    const { id, hasChat, duplicateIds } = contact;
    if (!duplicateIds?.length || hasChat || ids.has(id)) return contact;
    const [other] = duplicateIds;
    return ids.has(other) ? { ...contact, id: other, server: other.split('@')[1], duplicateIds: [id] } : contact;
  });
}

const hasAll = (contact: Content, content: Content) => Object.keys(missingIn(contact, content)).length === 0;

/** The cloud also answers with another contact if that one lists the ID as its duplicate. */
async function inCloudAs(id: string): Promise<DbContact | null> {
  const contact = await remoteDataProvider.contacts.get(id);
  return contact?.id === id ? contact : null;
}

/** Whether the contact here is as it was read, and no change of it waits. */
async function isUnchanged(contact: DbContact): Promise<boolean> {
  const now = await dbUtils.getContact(contact.id, false);
  return !!now && isSame(entered(now.customData), entered(contact.customData)) && !(await changeWaits('contact', contact.id));
}

/** Whether the contact here has the content and no change of it waits. A form that was open before can save the former text. */
async function hasHere(id: string, ...contents: Content[]): Promise<boolean> {
  const here = entered((await dbUtils.getContact(id, false))?.customData);
  return contents.every(content => hasAll(here, content)) && !(await changeWaits('contact', id));
}

/** An ID that gets a contact of its own does not belong to the one that lists it any more. */
const unlist = ({ id }: DbContact) => remoteDataProvider.contacts.update(id, {}, { duplicateIds: [] } as any);

/** Changes the contact in the cloud, also if it was deleted there or has never been there, and here. */
async function moveInCloud(kept: DbContact, cloud: DbContact | null, missing: Content, still: () => void): Promise<void> {
  const contacts = remoteDataProvider.contacts;
  // The tags are always sent: a change of what a person enters is what brings a deleted contact back.
  const payload = { customTags: cloud?.customData?.customTags ?? [], ...missing };
  const former = { version: cloud?.version ?? 0, customTags: cloud?.customData?.customTags ?? [] };
  try {
    await contacts.update(kept.id, payload, undefined, { former } as any);
  } catch (error) {
    if (cloud || !(error instanceof APIError) || error.status !== 404) throw error;
    still();
    await contacts.create({ ...kept, customData: { ...kept.customData, ...payload } });
  }
  still();
  const saved = await inCloudAs(kept.id);
  still();
  if (saved) await dbUtils.replaceContactContent(kept.id, saved.customData, saved.version ?? 1, kept.customData);
}

/** Leaves the contact in the cloud and here with its content and what is `missing`. */
async function join(kept: DbContact, cloud: DbContact | null, missing: Content, still: () => void): Promise<void> {
  if (!cloud || Object.keys(missing).length > 0) await moveInCloud(kept, cloud, missing, still);
  // A sync does not bring what the cloud has had since before the last one.
  else if (!hasAll(entered(kept.customData), entered(cloud.customData))) await dbUtils.replaceContactContent(kept.id, cloud.customData, cloud.version ?? 1, kept.customData);
}

/**
 * Removes a contact that the cloud does not have, once the other one has its content in the cloud. `listedBy`: the
 * contact that the cloud answers with for the ID, so this one was not deleted there. Returns whether anything changed.
 */
async function removeHere(contact: DbContact, listedBy: DbContact | null, other: DbContact, cloudOther: DbContact | null, still: () => void): Promise<boolean> {
  const content = entered(contact.customData);
  const before = entered(cloudOther?.customData);
  const missing = missingIn(before, content);
  if (Object.keys(missing).length > 0 && (!listedBy || !cloudOther)) {
    // Adds it, or removes it here if it was deleted in the cloud. The next time they are joined.
    await contactSyncManager.syncContact(contact.id);
    return false;
  }
  if (cloudOther) {
    if (!hasAll(before, entered(other.customData))) {
      await contactSyncManager.syncContact(other.id);
      return false;
    }
    if (!(await isUnchanged(other))) return false;
    await join(other, cloudOther, missing, still);
    // Read again: an edit can have arrived before the content was here.
    const saved = entered((await inCloudAs(other.id))?.customData);
    if (!hasAll(saved, before) || !hasAll(saved, content)) return true;
  }
  if (!(await hasHere(other.id, before, content)) || !(await isUnchanged(contact))) return true;
  still();
  await localDataProvider.contacts.delete(contact.id);
  return true;
}

/** Returns whether anything changed. */
async function removeDuplicate(keptId: string, duplicateId: string, hasChat: boolean): Promise<boolean> {
  const still = sameAccount();
  const [kept, duplicate] = [await dbUtils.getContact(keptId, false), await dbUtils.getContact(duplicateId, false)];
  if (!kept || !duplicate) return false;
  const inCloud = await isCloudSyncEnabled();
  // Joined only here, the other one would stay in the cloud. It is done when Cloud Sync runs again.
  if (!inCloud && await isCloudSyncTurnedOn()) return false;
  // A change that waits is still about the contact that it was made for.
  if (await changeWaits('contact', keptId) || await changeWaits('contact', duplicateId)) return false;
  still();

  if (!inCloud) {
    const missing = missingIn(entered(kept.customData), entered(duplicate.customData));
    if (Object.keys(missing).length > 0) await localDataProvider.contacts.update(keptId, missing);
    await localDataProvider.contacts.delete(duplicateId);
    return true;
  }

  const contacts = remoteDataProvider.contacts;
  const answeredDuplicate = await contacts.get(duplicateId);
  still();
  const answered = await contacts.get(keptId);
  still();
  const cloudDuplicate = answeredDuplicate?.id === duplicateId ? answeredDuplicate : null;
  let cloudKept = answered?.id === keptId ? answered : null;
  if (!cloudDuplicate) return removeHere(duplicate, answeredDuplicate, kept, cloudKept, still);
  if (!cloudKept && !hasChat) return removeHere(kept, answered, duplicate, cloudDuplicate, still);
  if (!cloudKept && answered) await unlist(answered);
  still();
  const content = entered(cloudDuplicate.customData);
  const before = entered(cloudKept?.customData);
  // What the cloud does not have yet would be lost. It is sent first, and the next time they are joined.
  const unsent = [
    ...(hasAll(content, entered(duplicate.customData)) ? [] : [duplicateId]),
    ...(hasAll(before, entered(kept.customData)) ? [] : [keptId]),
  ];
  for (const id of unsent) await contactSyncManager.syncContact(id);
  if (unsent.length > 0 || !(await isUnchanged(kept))) return false;
  const missing = missingIn(before, content);
  await join(kept, cloudKept, missing, still);
  // Both can have been edited meanwhile, here or on another device. The one that stays must have everything.
  cloudKept = await inCloudAs(keptId);
  still();
  const lastDuplicate = await inCloudAs(duplicateId);
  const saved = entered(cloudKept?.customData);
  if (!cloudKept || !hasAll(saved, before) || !hasAll(saved, content) || !isSame(entered(lastDuplicate?.customData), content)) return true;
  if (!(await hasHere(keptId, before, content)) || !(await isUnchanged(duplicate))) return true;
  still();
  const deletionEnds = deletionStarts(currentAccount(), 'contact', duplicateId);
  try {
    await contacts.delete(duplicateId);
    // An edit that was made meanwhile brings it back.
    const isEdited = !(await isUnchanged(duplicate));
    still();
    if (!isEdited) await localDataProvider.contacts.delete(duplicateId);
  } finally {
    deletionEnds();
  }
  // Another device can have removed the other one at the same time.
  const left = await contacts.get(keptId);
  still();
  if (left?.id !== keptId) {
    if (left) await unlist(left);
    still();
    await moveInCloud(kept, null, saved, still);
  }
  return true;
}

let running: Promise<void> | null = null;

/** Leaves one contact of each person, with what was entered in all of them. It is not a deletion by the user. */
export function removeDuplicates(contacts: WAContact[]): Promise<void> {
  running ??= (async () => {
    const pairs: Array<{ id: string; duplicateId: string; hasChat: boolean }> = [];
    for (const { id, hasChat, duplicateIds: [duplicateId] = [] } of withSureDuplicates(contacts)) {
      if (duplicateId && await dbUtils.getContact(id, false) && await dbUtils.getContact(duplicateId, false)) pairs.push({ id, duplicateId, hasChat: !!hasChat });
    }
    if (pairs.length > MAX_DUPLICATES_AT_ONCE) {
      debugLogger.warn('Too many duplicate contacts at once, none is removed:', pairs.length);
      return;
    }
    let changed = false;
    for (const { id, duplicateId, hasChat } of pairs) {
      try {
        if (await removeDuplicate(id, duplicateId, hasChat)) changed = true;
      } catch (error) {
        // Both stay, and the next sync of the contacts tries again.
        debugLogger.warn('Failed to remove a duplicate contact:', error);
      }
    }
    if (changed) window.dispatchEvent(new CustomEvent(CONTACTS_CHANGED_EVENT));
  })().finally(() => { running = null; });
  return running;
}
