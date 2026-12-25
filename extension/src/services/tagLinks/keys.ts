/** Whether a tag is also kept in WhatsApp, and as which label. Synced, because all devices of a number share its labels. */
export const linkKey = (number: string, tagId: string): string => `${linkPrefix(number)}${tagId}`;
export const linkPrefix = (number: string): string => `tagLink:${number}:`;

/** Who had both at the last comparison of this device. Never synced. */
export const STATE_PREFIX = 'tagLinkState:';
/** How the contacts were at that comparison. Never synced either. */
export const CONTACTS_KEY = `${STATE_PREFIX}contacts`;

/** A person edited the tags of a contact on this device: `{ id, before, after }`. */
export const TAGS_EDITED_EVENT = 'tags:edited';
/** What the page shows about tags has changed in the background. The detail tells whether contacts or tags did: `{ content: boolean }`. */
export const TAG_LINKS_EVENT = 'tags:links-changed';
