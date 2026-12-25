import type { DbContact } from '../types/whatsapp';
import { isSince } from './groupSync';

type ContactData = { contactInfo?: DbContact['contactInfo']; customData?: Partial<DbContact['customData']> };

/**
 * The messages of blocked contacts, of groups that are not switched on for the cloud, and those from before a group was
 * switched on, stay on this device. So they go to the cloud without the message text.
 * isBlocked is the state on this device. The contact itself may have waited in a queue. from: see uploadsFrom().
 */
export const withoutBlockedText = <T extends ContactData>(contact: T, isBlocked = contact.contactInfo?.isContactBlocked, from: number | null = 0): T => {
  const { customData } = contact;
  const contactInfo = contact.contactInfo && { ...contact.contactInfo, isContactBlocked: isBlocked };
  const staysHere = (time?: number) => isBlocked || !isSince(from, time);
  if (contactInfo?.preview && staysHere(contactInfo.preview.t)) contactInfo.preview = { ...contactInfo.preview, body: '' };
  const lastMessage = customData?.lastMessage;
  return {
    ...contact,
    ...(contactInfo ? { contactInfo } : {}),
    ...(lastMessage && staysHere(customData.lastMessageTimestamp ?? lastMessage.timestamp ?? lastMessage.t)
      ? { customData: { ...customData, lastMessage: { ...lastMessage, body: '' } } } : {}),
  };
};
