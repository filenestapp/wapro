import { getRecipientSafetyFlags } from '../pages/BulkMessage/utils/recipientSafety';
import type { DbContact, WAContact } from '../types/whatsapp';
import { isGroupContact } from './contactSelectorUtils';

type AnyContact = Pick<DbContact, 'id'> & Partial<DbContact>;

const isFilled = (value: unknown) => (Array.isArray(value) ? value.length > 0 : !!value);

/** What a person wrote or chose for a contact. The language and the actions are left out: every contact has some. */
const WRITTEN = ['customTags', 'notes', 'email', 'linkId', 'birthday', 'ced', 'aiAssistantEnabled'] as const;

/** Each of them is only set once there was a message. */
const MESSAGES = [
  'lastMessage', 'lastMessageTimestamp', 'lastSyncMessageId', 'lastSyncedMessageId', 'lastSyncedCloudMessageId', 'lastStatsMessageId',
] as const;

/**
 * Whether the user has anything to do with a contact. WhatsApp also reports people that the user never had contact with,
 * mostly members of groups. They are stored, but lists do not show them by themselves, and "everybody" does not mean them.
 */
export function isOwnContact(contact: AnyContact): boolean {
  const info = contact.contactInfo;
  const customData = contact.customData;
  return isGroupContact(contact)
    || !!(info?.isMe || info?.isMyContact || info?.isManual || info?.hasChat || info?.preview || info?.pin || info?.isContactBlocked)
    || isFilled(info?.labels)
    || [...WRITTEN, ...MESSAGES].some(field => isFilled(customData?.[field]));
}

/** Everybody that a message for all contacts goes to. */
export const isOwnRecipient = (contact: AnyContact): boolean =>
  isOwnContact(contact) && !getRecipientSafetyFlags(contact).isHardBlocked;

/** The names of a contact that was added by hand. A number that was pasted without a name has the number as its name. */
export const typedNames = (info?: Partial<WAContact>): Partial<WAContact> => (/[^\d\s()+.-]/.test(info?.name ?? '')
  ? { name: info!.name, formattedName: info!.formattedName || info!.name }
  : {});

/** The cloud keeps fields that it does not get. Another device may have added the contact by hand. */
export const withoutUnsetMark = <T extends Partial<WAContact> | undefined>(info: T): T =>
  (info?.isManual === false ? { ...info, isManual: undefined } : info);

/** Whether a message flow has no condition, and so goes to all own contacts. The numbers of days are only used with their condition. */
export const isForEverybody = (filters?: Record<string, any> | null): boolean =>
  !['birthdayFilter', 'cedFilter', 'selectedTags', 'selectedLabels', 'wasByLabel', 'minAge', 'maxAge']
    .some(field => isFilled(filters?.[field]) || filters?.[field] === 0);
