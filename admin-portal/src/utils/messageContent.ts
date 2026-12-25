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
  /** Of a contact card with one number. */
  phone?: string;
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
  ['silenced', 'silenced'],
  ['silencedbydnd', 'silenced'],
  ['silencedunknowncaller', 'silenced'],
  ['failed', 'failed'],
  ['unavailable', 'unavailable'],
  ['busy', 'busy'],
  ['abandoned', 'abandoned'],
  ['upcoming', 'upcoming'],
  ['ongoing', 'ongoing'],
  ['ringing', 'ongoing'],
]);

// For a call that we made, it was the other side that did not answer.
const OUTGOING_OUTCOMES = new Map<string, string>([['missed', 'noanswer'], ['rejected', 'rejectedbyother']]);

/** The end of the calls.outcome.* text of a WhatsApp call result. Undefined for a result without a text. */
export const callOutcome = (value: unknown, fromMe?: boolean): string | undefined => {
  const outcome = OUTCOMES.get((typeof value === 'string' ? value : '').toLowerCase().replace(/[\s_-]+/g, ''));
  return (fromMe && outcome && OUTGOING_OUTCOMES.get(outcome)) || outcome;
};

// The text of these types is what a person wrote or chose, also when it is JSON.
const TEXT_TYPES = new Set([
  'chat', 'text', 'hsm', 'comment', 'buttons_response', 'list_response', 'template_button_reply',
]);

const DATA_URL_RE = /^data:[\w.+-]+\/[\w.+-]+;/i;
// A JPEG, PNG, WebP or GIF file as text, also with line breaks.
const PICTURE_RE = /^(?:\/9j\/|iVBORw0KGgo|UklGR|R0lGOD)[A-Za-z0-9+/\r\n]{80,}={0,2}$/;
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

/** Whether the text is a file and not something that a person wrote. */
export const isFileData = (value: string) => DATA_URL_RE.test(value) || PICTURE_RE.test(value);

/** The text without a picture that WhatsApp puts in its place, such as the map of a location. */
const writtenText = (value: string) => (isFileData(value) ? undefined : textOf(value));

/** The extension stores the fields of a call as JSON in the text. Any of them can be missing. */
const readCall = (fields: Fields, isFromMe?: boolean): MessageContent => {
  const id = textOf(fields.id) || ''; // true_<chat>_<message> for a message of ours
  const fromMe = isFromMe ?? flagOf(fields.fromMe) ?? (/^(true|false)_/.test(id) ? id.startsWith('true_') : undefined);
  return {
    kind: 'call',
    call: {
      fromMe,
      video: flagOf(fields.isVideoCall),
      outcome: callOutcome(fields.callOutcome, fromMe),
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

/** =E5=BC=A0 is one character in UTF-8. Old contact files write names like this. */
const decodeQuotedPrintable = (value: string, charset: string) => {
  const encoder = new TextEncoder();
  const bytes = value.split(/(=[0-9A-F]{2})/i).flatMap((part, index) => (
    index % 2 ? [parseInt(part.slice(1), 16)] : [...encoder.encode(part)]
  ));
  try {
    return new TextDecoder(charset).decode(new Uint8Array(bytes));
  } catch {
    return new TextDecoder().decode(new Uint8Array(bytes)); // A charset that the browser does not know.
  }
};

/** The values of one property of a contact file. A property can have a group and parameters: item1.TEL;type=CELL:+1 */
const cardValues = (body: string, name: string) => {
  // A line that starts with a space continues the one before.
  const lines = body.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const values: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(?:[\w-]+\.)?([\w-]+)((?:;[^:]*)?):(.*)$/.exec(lines[index]);
    if (match?.[1].toUpperCase() !== name) continue;
    const parameters = match[2];
    let value = match[3];
    if (/QUOTED-PRINTABLE/i.test(parameters)) {
      while (value.endsWith('=') && index + 1 < lines.length) {
        index += 1;
        value = value.slice(0, -1) + lines[index];
      }
      value = decodeQuotedPrintable(value, /CHARSET="?([\w-]+)/i.exec(parameters)?.[1] || 'utf-8');
    }
    values.push(value.replace(/\\([,;\\])/g, '$1').trim());
  }
  return values.filter(Boolean);
};

const readContact = (body: string): MessageContent => {
  const phones = cardValues(body, 'TEL');
  const cards = body.match(/^BEGIN:VCARD/gim)?.length;
  return {
    kind: 'contact',
    text: cardValues(body, 'FN').join(', ') || undefined,
    phone: cards === 1 && phones.length === 1 ? phones[0] : undefined,
  };
};

/** Without the type: the extension always stores the ID of the message with a call. */
const isStoredCall = (fields: Fields) => (
  /^(true|false)_/.test(textOf(fields.id) || '')
  && ['callOutcome', 'callDuration', 'isVideoCall', 'callCreator', 'callParticipants'].some(key => key in fields)
);

/**
 * What to show for a message whose text is data and not written by a person. Null for a text, a link
 * or a file. Without a type, as in the list of contacts, the data itself has to tell what it is.
 */
export const readMessageContent = (body: string, type?: string, isFromMe?: boolean): MessageContent | null => {
  const value = body.trim();
  if (type && TEXT_TYPES.has(type.toLowerCase())) return null;

  if (!type) {
    if (/^BEGIN:VCARD/i.test(value)) return readContact(value);
    const fields = parseFields(value);
    if (!fields) return null;
    if (isStoredCall(fields)) return readCall(fields, isFromMe);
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
      return isData ? readEvent(parseFields(value) || {}) : { kind, text: writtenText(value) };
    case 'list':
      return isData ? readList(parseFields(value) || {}) : { kind, text: writtenText(value) };
    case 'contact':
      return /^BEGIN:VCARD/i.test(value) ? readContact(value) : { kind, text: writtenText(value) };
    case 'location':
    case 'poll':
    case 'product':
    case 'order':
    case 'invite':
      // The extension stores no data for these.
      return { kind, text: writtenText(value) };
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

/** 65 is 1:05 and 3725 is 1:02:05. Empty for less than a second. */
export const formatDuration = (seconds?: number): string => {
  const total = Math.floor(positive(seconds) ?? 0);
  if (total === 0) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(total / 60);
  return minutes < 60
    ? `${minutes}:${pad(total % 60)}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(total % 60)}`;
};

export const messageTitle = ({ kind, text, call }: MessageContent, t: Translate): string => {
  if (text) return text;
  if (call?.fromMe === undefined) return t(`chat.kind.${kind}`);
  const media = call.video === undefined ? 'call' : call.video ? 'video' : 'voice';
  return t(`chat.call.${call.fromMe ? 'outgoing' : 'incoming'}.${media}`);
};

/** The second line, such as "Answered · 0:27". Empty when there is nothing more to say. */
export const messageDetails = (
  { kind, text, phone, startsAt, call }: MessageContent,
  t: Translate,
  dateTime: (value: string) => string,
): string => [
  // The name of an event or a contact alone does not say what it is.
  text && ['event', 'list', 'contact', 'location', 'poll', 'product', 'order', 'invite'].includes(kind) && t(`chat.kind.${kind}`),
  phone,
  // Older records can have milliseconds.
  startsAt && startsAt < 1e14 && dateTime(new Date(startsAt < 1e12 ? startsAt * 1000 : startsAt).toISOString()),
  call?.outcome && t(`calls.outcome.${call.outcome}`),
  formatDuration(call?.seconds),
  call?.group && t('chat.call.group'),
  call?.link && t('calls.link'),
].filter(Boolean).join(' · ');

/** A call that somebody made to us and that nobody took. */
export const isMissedCall = ({ call }: MessageContent) => (
  call?.fromMe !== true && (call?.outcome === 'missed' || call?.outcome === 'silenced')
);

/** What a person wrote to a file whose address is missing. Empty when there is only a picture or an address. */
export const captionOf = (body: string): string => (/^https?:\/\/\S+$/i.test(body.trim()) ? '' : writtenText(body.trim()) || '');
