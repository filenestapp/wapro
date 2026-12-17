/**
 * Chats whose last message came from the customer: the "waiting for your reply"
 * list on the panel's Today page. Works on WA-JS chat models but only reads
 * plain fields, so the result can be posted to the panel.
 */

export interface WaitingChat {
  chatId: string;
  name: string;
  /** Text of the last message; empty when it is not text (see `kind`). */
  lastMessage: string;
  /** What the last message is, so the panel can label non-text messages. */
  kind: MessageKind;
  /** Unix seconds of the customer's last message. */
  timestamp: number;
  unreadCount: number;
}

export type MessageKind =
  | 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'location'
  | 'contact' | 'poll' | 'call' | 'pending' | 'other';

// System notices and protocol/reaction messages: never a customer waiting for a reply.
const SYSTEM_TYPES = new Set([
  'notification', 'notification_template', 'e2e_notification', 'gp2', 'protocol',
  'broadcast_notification', 'revoked', 'debug', 'newsletter_notification',
  'reaction', 'reaction_encryption',
]);

// Replies from Meta AI and other bots.
const BOT_TYPES = new Set(['rich_response', 'bot_response']);

// Message kinds that never represent an actionable customer request.
const EXCLUDED_KINDS = new Set<MessageKind>(['pending', 'call', 'sticker']);

// Already-read short closing acknowledgements that do not require a reply.
const CLOSING_ACKS = new Set([
  'ok', 'okay', 'k', 'kk', 'thanks', 'thank you', 'thank u', 'thx', 'tks', 'ty', 'tq',
  'got it', 'noted', 'sure', 'alright', 'all right', 'no problem', 'np', 'welcome',
  "you're welcome", 'bye', 'bye bye', 'see you', 'see ya',
  '好的', '好', '好滴', '好哒', '好嘞', '好呀', '好的呀', '收到', '收到了', '知道了',
  '明白', '明白了', '了解', '了解了', '谢谢', '谢谢啦', '谢谢你', '谢啦', '感谢',
  '非常感谢', '多谢', '不客气', '不用谢', '嗯', '嗯嗯', '哦', '哦哦', '加咯', '加了',
  '可以', '行', '没问题',
  'gracias', 'muchas gracias', 'de nada', 'vale', 'listo',
  'obrigado', 'obrigada', 'valeu', 'entendi', 'tudo bem',
]);

const ACK_EMOJIS = new Set([
  '👍', '🙏', '👌', '🤝', '❤', '👏', '😊', '😄', '😁', '🙂', '😉', '🥰', '😍', '😘',
  '🤗', '🙌', '✌', '🫶', '🫡', '💪', '✅', '✔', '☑', '💯', '🎉', '✨', '🔥', '💐', '🌹',
  '💕', '💖', '💗', '💓', '💜', '💙', '💚', '💛', '🧡', '🤍',
]);

const EMOJI_MODIFIER_RE = /[\uFE0E\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]/gu;
const NON_QUESTION_PUNCT_RE = /[!！.。,，~～、;；:：…·"`()（）\[\]【】\s]+/g;
const SEGMENT_SPLIT_RE = /[,，、;；!！.。~～]+/;
const QUESTION_MARK_RE = /[?？❓❔]/u;

const KIND_BY_TYPE: Record<string, MessageKind> = {
  chat: 'text',
  image: 'image',
  video: 'video',
  gif: 'video',
  ptv: 'video',
  audio: 'audio',
  ptt: 'audio',
  document: 'document',
  sticker: 'sticker',
  location: 'location',
  vcard: 'contact',
  multi_vcard: 'contact',
  poll_creation: 'poll',
  call_log: 'call',
  ciphertext: 'pending',
};

const LOOKBACK = 15;

const WAITING_WINDOW_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_LIMIT = 20;

function serializedId(chat: any): string {
  const id = chat?.id;
  if (!id) return '';
  if (typeof id === 'string') return id;
  return id._serialized || '';
}

/** The last message that isn't a system notice, newest first among loaded ones. */
function lastRealMessage(chat: any): any {
  const models: any[] =
    (typeof chat?.msgs?.getModelsArray === 'function' && chat.msgs.getModelsArray()) ||
    (Array.isArray(chat?.msgs?.models) && chat.msgs.models) ||
    [];
  for (let i = models.length - 1; i >= 0 && i >= models.length - LOOKBACK; i--) {
    const msg = models[i];
    if (msg && !SYSTEM_TYPES.has(msg.type)) return msg;
  }
  if (!models.length && typeof chat?.msgs?.last === 'function') {
    const last = chat.msgs.last();
    if (last && !SYSTEM_TYPES.has(last.type)) return last;
  }
  const preview = chat?.previewMessage;
  if (preview && !SYSTEM_TYPES.has(preview.type)) return preview;
  return null;
}

/** True only for an explicit `true` flag or a method that returns true. */
function flag(owner: any, name: string): boolean {
  const value = owner?.[name];
  if (typeof value === 'function') {
    try {
      return value.call(owner) === true;
    } catch {
      // Some WhatsApp ids throw here; treat them as a normal chat.
      return false;
    }
  }
  return value === true;
}

function isPublicServiceAccount(chat: any, chatId: string): boolean {
  return chatId === '0@c.us' || flag(chat?.id, 'isPSA') || flag(chat?.contact, 'isPSA');
}

function isFromMe(msg: any): boolean {
  if (typeof msg?.id?.fromMe === 'boolean') return msg.id.fromMe;
  return !!msg?.fromMe;
}

function previewText(msg: any, kind: MessageKind): string {
  const text = kind === 'text' ? msg?.body : msg?.caption;
  return text ? String(text).replace(/\s+/g, ' ').trim().slice(0, 120) : '';
}

function chatName(chat: any, chatId: string): string {
  return (
    chat?.formattedTitle ||
    chat?.name ||
    chat?.contact?.name ||
    chat?.contact?.pushname ||
    chat?.contact?.verifiedName ||
    chatId.split('@')[0]
  );
}

function stripAckEmojis(text: string): string {
  return Array.from(text.replace(EMOJI_MODIFIER_RE, ''))
    .filter((ch) => !ACK_EMOJIS.has(ch))
    .join('');
}

function isPureAckEmoji(text: string): boolean {
  const stripped = text.replace(EMOJI_MODIFIER_RE, '').replace(NON_QUESTION_PUNCT_RE, '');
  if (!stripped) return false;
  return Array.from(stripped).every((ch) => ACK_EMOJIS.has(ch));
}

function isClosingAcknowledgement(text: string): boolean {
  if (!text || QUESTION_MARK_RE.test(text)) return false;
  if (isPureAckEmoji(text)) return true;
  const parts = text
    .split(SEGMENT_SPLIT_RE)
    .map((part) => stripAckEmojis(part).replace(NON_QUESTION_PUNCT_RE, ' ').trim().toLowerCase())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => CLOSING_ACKS.has(part));
}

export function summarizeWaitingChats(chats: any[], nowSeconds: number, limit = DEFAULT_LIMIT): WaitingChat[] {
  const rows: WaitingChat[] = [];
  for (const chat of chats || []) {
    const chatId = serializedId(chat);
    if (!chatId.endsWith('@c.us') && !chatId.endsWith('@lid')) continue;
    if (chat.isGroup === true || chat.archive === true || flag(chat?.contact, 'isBot')) continue;
    if (isPublicServiceAccount(chat, chatId)) continue;
    const msg = lastRealMessage(chat);
    if (!msg || isFromMe(msg) || BOT_TYPES.has(msg.type)) continue;
    const kind = KIND_BY_TYPE[msg.type] || 'other';
    if (EXCLUDED_KINDS.has(kind)) continue;
    const lastMessage = previewText(msg, kind);
    if ((kind === 'text' || kind === 'other') && !lastMessage) continue;
    const unreadCount = Number(chat.unreadCount) > 0 ? Number(chat.unreadCount) : 0;
    if (unreadCount === 0 && (kind === 'text' || kind === 'other') && isClosingAcknowledgement(lastMessage)) {
      continue;
    }
    const timestamp = Number(msg.t || msg.timestamp || chat.t || 0);
    if (!timestamp || nowSeconds - timestamp > WAITING_WINDOW_SECONDS) continue;
    rows.push({
      chatId,
      name: chatName(chat, chatId),
      lastMessage,
      kind,
      timestamp,
      unreadCount,
    });
  }
  // Prioritize unread chats first, then longest-waiting first within each tier.
  rows.sort((a, b) => {
    const aUnread = a.unreadCount > 0 ? 1 : 0;
    const bUnread = b.unreadCount > 0 ? 1 : 0;
    if (aUnread !== bUnread) return bUnread - aUnread;
    return a.timestamp - b.timestamp;
  });
  return rows.slice(0, limit);
}
