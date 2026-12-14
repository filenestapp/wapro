import { sortContactsByPriority } from './contactSortFilter';

const normalizeText = (value: unknown): string => {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizePhone = (value: unknown): string => {
  return String(value ?? '').replace(/\D/g, '');
};

export const getContactId = (contact: any): string => {
  return String(contact?.id || contact?.externalId || contact?.contactInfo?.id || '');
};

export const getContactServer = (contact: any): string => {
  const id = getContactId(contact);
  return String(
    contact?.contactInfo?.server ||
      contact?.server ||
      (id.includes('@') ? id.split('@').pop() : '') ||
      ''
  );
};

export const isGroupContact = (contact: any): boolean => {
  const id = getContactId(contact);
  return Boolean(
    contact?.contactInfo?.isGroup ||
      getContactServer(contact) === 'g.us' ||
      id.endsWith('@g.us')
  );
};

export const isPersonalContact = (contact: any): boolean => {
  const id = getContactId(contact);
  if (!id || id === '0@c.us' || isGroupContact(contact)) {
    return false;
  }

  const serverName = normalizeText(contact?.contactInfo?.serverName);
  if (serverName === 'personal') {
    return true;
  }

  const server = getContactServer(contact);
  return server === 'c.us' || server === 'lid';
};

export const getContactDisplayName = (contact: any): string => {
  const info = contact?.contactInfo || {};
  const id = getContactId(contact);
  return String(
    info.displayName ||
      info.formattedName ||
      info.name ||
      info.pushname ||
      info.notifyName ||
      info.shortName ||
      contact?.displayName ||
      contact?.name ||
      contact?.customData?.name ||
      id.split('@')[0] ||
      'Unknown'
  );
};

export const getContactPhone = (contact: any): string => {
  const info = contact?.contactInfo || {};
  const id = getContactId(contact);
  return String(
    info.phone ||
      contact?.phone ||
      normalizePhone(info.formattedPhone) ||
      normalizePhone(id.split('@')[0])
  );
};

export const matchesContactSelectorQuery = (contact: any, rawQuery: string): boolean => {
  const query = normalizeText(rawQuery);
  if (!query) {
    return true;
  }

  const info = contact?.contactInfo || {};
  const customData = contact?.customData || {};
  const textCandidates = [
    getContactId(contact),
    contact?.externalId,
    info.id,
    info.displayName,
    info.formattedName,
    info.name,
    info.pushname,
    info.notifyName,
    info.shortName,
    info.verifiedName,
    info.phone,
    info.formattedPhone,
    contact?.displayName,
    contact?.name,
    contact?.phone,
    customData.email,
    customData.notes,
    ...(Array.isArray(customData.customTags) ? customData.customTags : []),
  ];

  const textHaystack = textCandidates.map(normalizeText).filter(Boolean).join(' ');
  if (textHaystack.includes(query)) {
    return true;
  }

  const queryDigits = normalizePhone(query);
  if (!queryDigits) {
    return false;
  }

  const phoneHaystack = [
    getContactId(contact),
    contact?.externalId,
    info.id,
    info.phone,
    info.formattedPhone,
    contact?.phone,
  ].map(normalizePhone).filter(Boolean).join(' ');

  return phoneHaystack.includes(queryDigits);
};

export const sortContactsForSelector = (contacts: any[]): any[] => {
  return sortContactsByPriority(contacts);
};
