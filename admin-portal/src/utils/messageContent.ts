import type { MessageBodyKind } from './messageBody.ts';

export type MessageKind =
  | Exclude<MessageBodyKind, 'empty'>
  | 'contact' | 'location' | 'deleted' | 'encrypted'
  | 'call' | 'poll' | 'event' | 'list' | 'product' | 'order' | 'invite' | 'notice' | 'other' | 'unsupported';

const TYPE_KINDS = new Map<string, MessageKind>([
  ['image', 'image'],
  ['picture', 'image'],
  ['sticker', 'image'],
  ['album', 'image'],
  ['video', 'video'],
  ['gif', 'video'],
  ['ptv', 'video'],
  ['audio', 'audio'],
  ['ptt', 'audio'],
  ['document', 'document'],
  ['pdf', 'document'],
  ['vcard', 'contact'],
  ['multi_vcard', 'contact'],
  ['contacts', 'contact'],
  ['location', 'location'],
  ['revoked', 'deleted'],
  ['ciphertext', 'encrypted'],
  ['call_log', 'call'],
  ['poll_creation', 'poll'],
  ['event_creation', 'event'],
  ['event_response', 'event'],
  ['list', 'list'],
  ['product', 'product'],
  ['order', 'order'],
  ['groups_v4_invite', 'invite'],
  ['notification', 'notice'],
  ['notification_template', 'notice'],
  ['broadcast_notification', 'notice'],
  ['newsletter_notification', 'notice'],
  ['e2e_notification', 'notice'],
  ['gp2', 'notice'],
  ['protocol', 'notice'],
]);

/** What a WhatsApp message type is shown as. Undefined for text and types without an own name. */
export const messageTypeKind = (type?: string): MessageKind | undefined => TYPE_KINDS.get((type || '').toLowerCase());

export interface MessageContent {
  kind: MessageKind;
  /** Written by a person, such as the name of an event. Without it the kind is shown. */
  text?: string;
  /** Unix seconds: the start of an event. */
  startsAt?: number;
  call?: {
    /** Undefined when the record does not say who called. */
    fromMe?: boolean;
    video?: boolean;
    /** The end of a calls.outcome.* text. */
    outcome?: string;
    seconds?: number;
    group: boolean;
    link: boolean;
  };
}

type Fields = Record<string, unknown>;

const OUTCOMES = new Map<string, string>([
  ['completed', 'completed'],
  ['connected', 'completed'],
  ['accepted', 'completed'],
  ['answered', 'completed'],
  ['acceptedelsewhere', 'acceptedelsewhere'],
  ['answeredelsewhere', 'acceptedelsewhere'],
  ['missed', 'missed'],
  ['rejected', 'rejected'],
  ['declined', 'rejected'],
  ['cancelled', 'cancelled'],
  ['canceled', 'cancelled'],
  ['silencedbydnd', 'silenced'],
  ['silencedunknowncaller', 'silenced'],
  ['failed', 'failed'],
  ['unavailable', 'failed'],
  ['ongoing', 'ongoing'],
  ['ringing', 'ongoing'],
]);

// For a call that we made, it was the other side that did not answer.
const OUTGOING_OUTCOMES = new Map<string, string>([['missed', 'noanswer'], ['rejected', 'rejectedbyother']]);

const LOOKS_LIKE_JSON_RE = /^(\{\s*["}]|\[\s*[\]{"[])/;

const parseFields = (body: string): Fields | null => {
  if (!body.startsWith('{')) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '') || undefined;
const flagOf = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
const positive = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

/** The extension stores the fields of a call as JSON in the text. Any of them can be missing. */
const readCall = (fields: Fields, isFromMe?: boolean): MessageContent => {
  const id = textOf(fields.id) || ''; // true_<chat>_<message> for a message of ours
  const fromMe = isFromMe ?? flagOf(fields.fromMe) ?? (/^(true|false)_/.test(id) ? id.startsWith('true_') : undefined);
  const outcome = OUTCOMES.get((textOf(fields.callOutcome) || '').toLowerCase().replace(/[\s_-]+/g, ''));
  return {
    kind: 'call',
    call: {
      fromMe,
      video: flagOf(fields.isVideoCall),
      outcome: (fromMe && outcome && OUTGOING_OUTCOMES.get(outcome)) || outcome,
      seconds: positive(fields.callDuration),
      group: id.includes('@g.us') || (Array.isArray(fields.callParticipants) && fields.callParticipants.length > 1),
      link: fields.isCallLink === true,
    },
  };
};

const readEvent = (fields: Fields): MessageContent => (
  { kind: 'event', text: textOf(fields.eventName), startsAt: positive(fields.eventStartTime) }
);

const readList = (fields: Fields): MessageContent => (
  { kind: 'list', text: textOf(fields.title) || textOf(fields.description) }
);

const readContact = (body: string): MessageContent => (
  { kind: 'contact', text: textOf(/^(?:item\d+\.)?FN[^:\r\n]*:(.*)$/im.exec(body)?.[1]) }
);

/**
 * What to show for a message whose text is data and not written by a person. Null for a text, a link
 * or a file. Without a type, as in the list of contacts, the data itself has to tell what it is.
 */
export const readMessageContent = (body: string, type?: string, isFromMe?: boolean): MessageContent | null => {
  const value = body.trim();
  if (type?.toLowerCase() === 'chat') return null; // A person can also send JSON.

  if (!type) {
    if (/^BEGIN:VCARD/i.test(value)) return readContact(value);
    const fields = parseFields(value);
    if (!fields) return null;
    if (['callOutcome', 'callDuration', 'isVideoCall'].some(key => key in fields)) return readCall(fields, isFromMe);
    if ('eventName' in fields && 'eventStartTime' in fields) return readEvent(fields);
    if ('buttonText' in fields && Array.isArray(fields.sections)) return readList(fields);
    return null;
  }

  const kind = messageTypeKind(type) || (type.toLowerCase().startsWith('event') ? 'event' : undefined);
  const isData = LOOKS_LIKE_JSON_RE.test(value);
  switch (kind) {
    case 'call':
      return readCall(parseFields(value) || {}, isFromMe);
    case 'event':
      return readEvent(parseFields(value) || {});
    case 'list':
      return isData ? readList(parseFields(value) || {}) : { kind, text: textOf(value) };
    case 'contact':
      return /^BEGIN:VCARD/i.test(value) ? readContact(value) : { kind, text: isData ? undefined : textOf(value) };
    case 'location':
      // WhatsApp puts a small picture of the map here.
      return { kind, text: isData || /^\S{100,}$/.test(value) ? undefined : textOf(value) };
    case 'poll':
    case 'product':
    case 'order':
    case 'invite':
      return { kind, text: isData || /^\S{100,}$/.test(value) ? undefined : textOf(value) };
    case 'notice':
    case 'deleted':
    case 'encrypted':
      return { kind };
    case undefined:
      // A type that nobody has named yet: its text if there is one, never its data.
      if (!value) return { kind: 'other' };
      return isData ? { kind: 'unsupported' } : null;
    default:
      return null;
  }
};

type Translate = (id: string) => string;

/** Minutes and seconds of a call. */
export const formatDuration = (seconds: number) => (
  seconds > 0 ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '-'
);

export const messageTitle = ({ kind, text, call }: MessageContent, t: Translate): string => {
  if (text) return text;
  if (call?.fromMe === undefined) return t(`chat.kind.${kind}`);
  const media = call.video === undefined ? 'call' : call.video ? 'video' : 'voice';
  return t(`chat.call.${call.fromMe ? 'outgoing' : 'incoming'}.${media}`);
};

/** The second line, such as "Answered · 0:27". Empty when there is nothing more to say. */
export const messageDetails = (
  { kind, text, startsAt, call }: MessageContent,
  t: Translate,
  dateTime: (value: string) => string,
): string => [
  // The name of an event or a contact alone does not say what it is.
  text && ['event', 'list', 'contact', 'poll', 'product', 'order', 'invite'].includes(kind) && t(`chat.kind.${kind}`),
  // Older records can have milliseconds.
  startsAt && startsAt < 1e14 && dateTime(new Date(startsAt < 1e12 ? startsAt * 1000 : startsAt).toISOString()),
  call?.outcome && t(`calls.outcome.${call.outcome}`),
  call?.seconds && formatDuration(call.seconds),
  call?.group && t('chat.call.group'),
  call?.link && t('calls.link'),
].filter(Boolean).join(' · ');

/** A call that somebody made to us and that nobody took. */
export const isMissedCall = ({ call }: MessageContent) => (
  call?.fromMe !== true && (call?.outcome === 'missed' || call?.outcome === 'silenced')
);
