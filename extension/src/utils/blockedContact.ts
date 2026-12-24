import type { DbContact } from '../types/whatsapp';

type ContactData = { contactInfo?: DbContact['contactInfo']; customData?: Partial<DbContact['customData']> };

/**
 * The messages of blocked contacts stay on this device, so these contacts go to the cloud without the message text.
 * isBlocked is the state on this device. The contact itself may have waited in a queue.
 */
export const withoutBlockedText = <T extends ContactData>(contact: T, isBlocked = contact.contactInfo?.isContactBlocked): T => {
  const { customData } = contact;
  const contactInfo = contact.contactInfo && { ...contact.contactInfo, isContactBlocked: isBlocked };
  if (isBlocked && contactInfo?.preview) contactInfo.preview = { ...contactInfo.preview, body: '' };
  return {
    ...contact,
    ...(contactInfo ? { contactInfo } : {}),
    ...(isBlocked && customData?.lastMessage ? { customData: { ...customData, lastMessage: { ...customData.lastMessage, body: '' } } } : {}),
  };
};
