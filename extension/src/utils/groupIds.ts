/** Kept apart from groupSync.ts, because the content script has no database. */
export const isGroupId = (id?: string): boolean => !!id?.endsWith('@g.us');

/**
 * The groups that a message belongs to. Its ID holds the ID of the chat too: false_123@g.us_3EB0_5@c.us. The two can
 * differ: a message that is quoted from a group in another chat, or one whose chat is given as the person who wrote it.
 */
export const groupsOfMessage = (chatId?: string, messageId?: string): string[] =>
  [...new Set([chatId, ...String(messageId ?? '').split('_')].filter((id): id is string => isGroupId(id)))];
