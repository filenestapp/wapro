/** Collects the values an integration action sends about a chat, and only those. */

import type { ChatMessage, DbContact, IntegrationInput, WAContact } from '../types/whatsapp';

export interface InputSource {
  chatId?: string;
  message?: Partial<ChatMessage> | null;
  messages?: Partial<ChatMessage>[];
  getContact: (chatId: string) => Promise<DbContact | null>;
  /** The person who wrote a message in a group. */
  getSender: (id: string) => Promise<Partial<WAContact> | null>;
  getUser: () => Promise<Partial<WAContact> | null>;
}

/** Their `body` is a preview of the file, not a text. */
const MEDIA_TYPES = new Set(['image', 'video', 'gif', 'ptv', 'audio', 'ptt', 'voice', 'document', 'sticker', 'location']);

/** WhatsApp ids come as a text or as an object. */
const idText = (id: any): string => String(id?._serialized ?? id ?? '');

const nameOf = (contact: Partial<WAContact> | null | undefined): string =>
  contact?.name || contact?.displayName || contact?.pushname || contact?.formattedName || contact?.notifyName || '';

const textOf = (message: Partial<ChatMessage>): string =>
  message.caption || (MEDIA_TYPES.has(String(message.type)) ? '' : String(message.body ?? ''));

/** Unix time in milliseconds. WhatsApp itself counts in seconds. */
const timeOf = (message: Partial<ChatMessage>): number | undefined => {
  const time = Number(message.timestamp ?? message.t);
  if (!Number.isFinite(time) || time <= 0) return undefined;
  return Math.round(time < 1e11 ? time * 1000 : time);
};

/** The phone number of a personal chat. A chat with a hidden number (@lid) has none in its id. */
const phoneInId = (chatId: string): string => /^(\d+)(?::\d+)?@(?:c\.us|s\.whatsapp\.net)$/.exec(chatId)?.[1] ?? '';

/** A WhatsApp page that does not answer must not hold the action back. */
const WAIT_MS = 3000;

const once = <T>(load: () => Promise<T | null>) => {
  let loaded: Promise<T | null> | undefined;
  return () => {
    if (!loaded) {
      let waiting: ReturnType<typeof setTimeout> | undefined;
      // A value that cannot be read is left out. The server says so where an action cannot do without it.
      loaded = Promise.race([
        load().catch(() => null),
        new Promise<null>((resolve) => { waiting = setTimeout(() => resolve(null), WAIT_MS); }),
      ]).finally(() => clearTimeout(waiting));
    }
    return loaded;
  };
};

export async function buildActionInput(inputs: string[], source: InputSource): Promise<IntegrationInput> {
  // Flows on a schedule run without a chat.
  const chatId = source.chatId?.includes('@') ? source.chatId : '';
  const message = source.message ?? null;
  const isGroup = chatId.endsWith('@g.us');
  const senderId = !message || message.fromMe ? '' : idText(message.author || message.from) || (isGroup ? '' : chatId);

  const contact = once(async () => (chatId ? source.getContact(chatId) : null));
  const user = once(source.getUser);
  const sender = once(async () => (senderId ? source.getSender(senderId) : null));

  const values: Record<string, () => unknown> = {
    'contact.id': () => chatId,
    'contact.isGroup': () => (chatId ? isGroup : undefined),
    'contact.phone': async () => (isGroup ? '' : (await contact())?.contactInfo?.phone || phoneInId(chatId)),
    'contact.name': async () => nameOf((await contact())?.contactInfo),
    'contact.email': async () => (await contact())?.customData?.email,
    'contact.tags': async () => (await contact())?.customData?.customTags?.filter((tag) => typeof tag === 'string'),
    'message.id': () => idText(message?.id),
    'message.text': () => (message ? textOf(message) : ''),
    'message.at': () => (message ? timeOf(message) : undefined),
    'message.fromMe': () => (message ? Boolean(message.fromMe) : undefined),
    'sender.id': async () => (message?.fromMe ? idText((await user())?.id) : senderId),
    'sender.name': async () => nameOf(message?.fromMe ? await user() : await sender()),
    'user.id': async () => idText((await user())?.id),
    'user.name': async () => nameOf(await user()),
    'chat.messages': () => (source.messages ?? [])
      .map((item) => ({ fromMe: Boolean(item.fromMe), at: timeOf(item), text: textOf(item) }))
      .filter((item) => item.text !== ''),
  };

  const input: IntegrationInput = {};
  await Promise.all(inputs.map(async (name) => {
    const value = await values[name]?.();
    if (value === undefined || value === null || value === '') return;
    const [group, field] = name.split('.');
    input[group] = { ...input[group], [field]: value };
  }));
  return input;
}
