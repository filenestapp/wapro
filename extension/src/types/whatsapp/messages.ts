import type { WAContact } from './contacts';
import type { CallLogMessageFields } from '../../utils/callLogMessage';

export interface TranslationRequest {
  text: string;
  target_language: string;
  source_language?: string;
  context?: string[];
  message_id?: string;
  chat_id?: string;
}

export interface ChatMessagesMap {
  [chatId: string]: ChatMessage[];
}
export interface ChatLastMessageIdMap {
  [chatId: string]: string | { messageId: string; timestamp?: number };
}
export interface ChatMessage extends CallLogMessageFields {
  id: string;
  serialized: string;
  chatId?: string;
  type: string;
  body: string;
  caption?: string;
  timestamp: number;
  t?: number;
  from?: string;
  fromName?: string;
  to?: string;
  fromMe?: boolean;
  author?: string;
  pushname?: string;
  notifyName?: string;
  verifiedName?: string;
  ack?: number;
  star?: boolean;
  broadcast?: boolean;
  forwarded?: boolean;
  forwardingScore?: number;
  hasMedia?: boolean;
  mediaKey?: string;
  mimetype?: string;
  filename?: string;
  filesize?: number;
  lat?: number;
  lng?: number;
  loc?: string;
  quotedMsgId?: string;
  quotedMsg?: ChatMessage;
  isGroupMsg?: boolean;
  participant?: string;
  mentionedJidList?: string[];
  bizPrivacyStatus?: number;
  accuracy?: number;
  speed?: number;
  degrees?: number;
  subtype?: string;
  _raw?: any;
  isFromMe?: boolean;
  isMedia?: boolean;
  hasReaction?: boolean;
  isForwarded?: boolean;
  extra?: any;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
  source?: string;
  blobUrl?: string;
  list?: any;
  listResponse?: any;
  eventDescription?: string;
  eventEndTime?: number;
  eventExtraGuestsAllowed?: boolean;
  eventInvalidated?: boolean;
  eventIsScheduledCall?: boolean;
  eventJoinLink?: string;
  eventLocation?: any;
  eventName?: string;
  eventStartTime?: number;
  album?: any;
  filehash?:string;
  duration?:number;
}

export interface ServerChatMessage {
  id: string;
  chatId: string;
  from: string;
  to: string;
  body: any;
  type: string;
  timestamp: number;
  isFromMe: boolean;
  isMedia: boolean;
  ack: number;
  hasReaction: boolean;
  isForwarded: boolean;
  extra?: any;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
  source?: string;
  blobUrl?: string;
  quoteMsg?: ServerChatMessage;
}

export interface messageSendResult {
  outcome?: 'sent' | 'failed' | 'unconfirmed';
  /** The page never answered openChat, so the text was never submitted. */
  openChatUnanswered?: true;
  ack?: number;
  messageSendResult?: string;
  id?: string;
  t?: number;
  quotedMsgFallback?: boolean;
  quotedMsgError?: string;
}

export interface TranslationResult {
  success: boolean;
  originalText: string;
  translatedText?: string;
  targetLanguage: string;
  sourceLanguage?: string;
  error?: string;
  confidence?: number;
  messageId: string;
  timestamp: number;
}

export interface WAStatusChange {
  ready: boolean;
  user?: WAContact;
}
