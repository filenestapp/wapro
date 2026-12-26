import type { ContactId, ContactModel, WAContact } from './contacts';
import type { ChatMessage, messageSendResult } from './messages';

export interface WPPConn {
  getMyUserId(): ContactId;
  msgFindQuery(type: string, params?: any): Promise<any[]>;
  isMainReady?(): boolean;
}

export interface WPPContact {
  get(contactId: ContactId | string): Promise<ContactModel>;
  list(): Promise<ContactModel[]>;
  getProfilePictureUrl(contactId: ContactId | string, full?: boolean): Promise<string | null>;
  getStatus(contactId: ContactId | string): Promise<string | null>;
}

export interface SendMsgResultObject {
  count?: number | null;
  messageSendResult: string;
  t?: number;
}

export interface SendMessageReturn {
  ack: number;
  from?: string;
  id: string;
  latestEditMsgKey?: any;
  sendMsgResult: Promise<SendMsgResultObject>;
  to?: string;
}

export interface uploadMetadata {
  messageId: string;
  type: string;
  mimetype: string;
  chatId: string;
  caption?: string;
  filehash?: string;
  /** Seconds. The time of the message: the files of a group are uploaded only from when it was switched on. */
  timestamp?: number;
  /** The media session that asked for the file. The panel refuses the upload in any other one. */
  session?: string;
}

export interface SendMessageOptions {
  createChat?: boolean;
  delay?: number;
  detectMentioned?: boolean;
  markIsRead?: boolean;
  mentionedList?: string[];
  messageId?: string;
  quotedMsg?: string;
  quotedMsgPayload?: string;
  waitForAck?: boolean;
  [key: string]: any;
}

export interface CatalogMessageOptions {
  title?: string;
  description?: string;
  textMessage?: string;
  jpegThumbnail?: string;
}

export interface ScheduledCallMessageOptions {
  title?: string;
  description?: string;
  callType?: 'voice' | 'video';
  scheduledTimestampMs: number;
}

export interface OrderItem {
  type: 'product' | 'custom';
  id?: string;
  name?: string;
  price?: number;
  qnt: number;
}

export interface OrderMessageOptions {
  tax?: number;
  shipping?: number;
  discount?: number;
  pix?: {
    keyType: 'CPF' | 'CNPJ' | 'PHONE' | 'EMAIL' | 'EVP';
    key: string;
    name: string;
  };
}

export interface EventMessageOptions {
  name?: string;
  description?: string;
  startTime?: number;
  endTime?: number;
  location?: {
    degreesLatitude: number;
    degreesLongitude: number;
    name?: string;
    address?: string;
  };
  callType?: 'voice' | 'video';
}

export interface PollMessageOptions {
  selectableCount?: number;
}

export interface PixKeyParams {
  instructions?: string;
  key: string;
  keyType: 'CPF' | 'CNPJ' | 'PHONE' | 'EMAIL' | 'EVP';
  name: string;
}

export interface LocationMessageOptions {
  lat: number;
  lng: number;
  name?: string;
  address?: string;
  url?: string;
  buttons?: Array<{
    url?: string;
    phoneNumber?: string;
    id?: string;
    text: string;
  }>;
}

export interface ListMessageOptions {
  buttonText: string;
  description: string;
  title?: string;
  footer?: string;
  sections: Array<{
    title?: string;
    rows: Array<{
      rowId: string;
      title: string;
      description?: string;
    }>;
  }>;
}

export interface VCardContact {
  id: string;
  name: string;
}

export interface WPPChat {
  getActiveChat?(): { id: { _serialized: string }; formattedTitle?: string } | undefined;
  sendTextMessage(contactId: ContactId | string, message: string, options?: SendMessageOptions): Promise<SendMessageReturn>;
  sendFileMessage(contactId: ContactId | string, file: File, options?: any): Promise<SendMessageReturn>;
  openChatBottom(contactId: ContactId | string): Promise<any>;
  openChatAt(contactId: ContactId | string, messageId: string): Promise<any>;
  getMessages(chatId: string, options?: any): Promise<any[]>;
  downloadMedia(messageId: string): Promise<any>;
  setInputText(text: string, chatId?: string): Promise<any>;
  getMessageById(messageId: string): Promise<any>;
  sendCatalogMessage(chatToSend: string, chatFromCatalog: string, opts: CatalogMessageOptions): Promise<SendMessageReturn>;
  sendScheduledCallMessage(chatId: string, options: ScheduledCallMessageOptions): Promise<SendMessageReturn>;
  sendChargeMessage(chatId: string, items: OrderItem[], options?: OrderMessageOptions): Promise<SendMessageReturn>;
  sendEventMessage(chatId: string, options: EventMessageOptions): Promise<SendMessageReturn>;
  sendCreatePollMessage(chatId: string, name: string, choices: string[], options?: PollMessageOptions): Promise<SendMessageReturn>;
  sendPixKeyMessage(chatId: string, params: PixKeyParams, options?: SendMessageOptions): Promise<SendMessageReturn>;
  sendLocationMessage(chatId: string, options: LocationMessageOptions): Promise<SendMessageReturn>;
  sendListMessage(chatId: string, options: ListMessageOptions): Promise<SendMessageReturn>;
  sendVCardContactMessage(
    chatId: string,
    contacts: string | ContactId | VCardContact | (string | ContactId | VCardContact)[],
    options?: SendMessageOptions
  ): Promise<SendMessageReturn>;
  sendReactionToMessage(messageId: string | any, reaction: string | false | null): Promise<{ sendMsgResult: string }>;
  pin(chatId: string | any, pin?: boolean): Promise<{ pin: boolean; wid: any }>;
  list(options?: any): Promise<any[]>;
  get(chatId: string): any | undefined;
  forwardMessages(
    toChatId: any,
    msgsId: any[],
    options?: any,
  ): Promise<any[]>;
  forwardMessage(
    toChatId: any,
    msgId: any,
    options?: any,
  ): Promise<boolean>
}

export interface WPPLabels {
  getAllLabels(): Promise<any[]>;
  addNewLabel(name: string, options?: { labelColor?: string | number }): Promise<any>;
  addOrRemoveLabels(contactId: string[], options?: any[]): Promise<any>;
  editLabel(labelId: string, options?: { name?: string; labelColor?: string | number }): Promise<any>;
  deleteLabel(labelId: string): Promise<any>;
  createLabel(name: string, color?: string | number): Promise<any>;
}

export interface WPPLists {
  list(): Array<{ id: string; name: string; hexColor: string }>;
  create(name: string, chatIds?: string[], color?: string | number): Promise<string>;
  addChats(listId: string, chatIds: string[]): Promise<void>;
  removeChats(listId: string, chatIds: string[]): Promise<void>;
  rename(listId: string, name: string): Promise<void>;
  remove(listId: string): Promise<void>;
  getColorPalette(): string[];
}

/** A label or list of WhatsApp. `chats` are IDs of chats. */
export interface WAList {
  /** Includes Chat entries not yet in the chat store, for deletion checks. */
  storedChats?: string[];
  unreadable?: boolean;
  id: string;
  name: string;
  colorHex?: string;
  chats: string[];
  /** WhatsApp made it, for example "Paid". */
  isPreset: boolean;
}

export interface WAListState {
  /** Time at which the page collected the label membership. */
  readAt: number;
  revision?: string;
  isEditable: boolean;
  /** Whether WhatsApp has any label, also one of its own filters. Without one it may not have loaded them. */
  hasLabels: boolean;
  lists: WAList[];
  /** Every chat. Only these can be in a list. */
  chatIds: string[];
  /** The other ID of the same person, in both directions, for the IDs of chats that WhatsApp links with exactly one other. */
  linked: Record<string, string>;
  /** When chats were deleted since the page was loaded. They can be back. */
  removedChats: Record<string, number>;
  /** Another one after each reload. */
  page: string;
}

export interface ListAnswer {
  unknown?: boolean;
  id?: string;
  changed?: string[];
  error?: string;
}

export interface WPPEV {
  on(event: string, callback: (...data: any) => void): void;
  off(event: string, callback?: (...data: any) => void): void;
}

export interface WPPBlocklist {
  all(): any[];
}

export interface WPPProfile {
  isBusiness(): boolean | undefined;
}

export interface WPP {
  conn: WPPConn;
  contact: WPPContact;
  chat: WPPChat;
  labels: WPPLabels;
  lists?: WPPLists;
  ev: WPPEV;
  profile?: WPPProfile;
  blocklist?: WPPBlocklist;
  whatsapp?: {
    Cmd?: any;
    getQuotedMsgObj?: any;
    functions?: {
      msgFindCallLog(params?: any): Promise<any[]>;
      labelsEditingEnabled?(): boolean;
    };
    /** What WhatsApp knows about the two IDs of a person. */
    lidPnCache?: {
      getPhoneNumber?(lid: any): any;
      getCurrentLid?(phoneNumber: any): any;
    };
    ChatStore?: any;
    LabelStore?: any;
  };
  util?: {
    blobToBase64(blob: Blob): Promise<string>;
  };
  webpack?: {
    onReady(callback: () => void): void;
  };
  isFullReady?: boolean;
  isReady?: boolean;
  group?: {
    getParticipants(groupId: string): Promise<any[]>;
  };
}

export interface WAPro {
  isReady(): boolean;
  getCurrentUser(): Promise<WAContact> | null;
  getContact(id: string): Promise<WAContact>;
  getChat(id: string): Promise<WAContact>;
  getChatMessages(id: string): Promise<WAContact>;
  sendTextMessage(chatId: string, text: string): Promise<WAContact>;
  sendImageMessage(chatId: string, image: File): Promise<WAContact>;
  sendFileMessage(chatId: string, file: File): Promise<WAContact>;
  sendVideoMessage(chatId: string, video: File): Promise<WAContact>;
}

export interface WAProInterface {
  isReady(): boolean;
  isFullReady?: boolean;
  initializeEventListeners(): void;
  debugWPPState(): void;
  getCurrentUser(): Promise<WAContact | null>;
  getContact(contactId: string): Promise<WAContact | null>;
  getAllContacts(): Promise<WAContact[]>;
  getContactProfilePicture(contactId: string, full?: boolean): Promise<string | null>;
  getGroupParticipants(groupId: string): Promise<WAContact[]>;
  sendMessage(contactId: string, message: string, options?: any): Promise<messageSendResult>;
  sendFileMessage(contactId: string, file: any, caption?: string): Promise<messageSendResult>;
  sendCatalogMessage(chatToSend: string, chatFromCatalog: string, opts: any): Promise<messageSendResult>;
  sendScheduledCallMessage(chatId: string, options: any): Promise<messageSendResult>;
  sendChargeMessage(chatId: string, items: any[], options?: any): Promise<messageSendResult>;
  sendEventMessage(chatId: string, options: any): Promise<messageSendResult>;
  sendCreatePollMessage(chatId: string, name: string, choices: string[], options?: any): Promise<messageSendResult>;
  sendPixKeyMessage(chatId: string, params: any, options?: any): Promise<messageSendResult>;
  sendLocationMessage(chatId: string, options: any): Promise<messageSendResult>;
  sendListMessage(chatId: string, options: any): Promise<messageSendResult>;
  sendVCardContactMessage(chatId: string, contacts: any, options?: any): Promise<messageSendResult>;
  sendReactionToMessage(messageId: string, reaction: string | false | null): Promise<messageSendResult>;
  openChat(contactId: string): Promise<any>;
  setInputText(text: string, chatId?: string): Promise<any>;
  getMessageById(messageId: string): Promise<any>;
  downloadMedia(message: ChatMessage, blob: boolean, imageCompress: boolean, caption: boolean): Promise<any>;
  getQuotedMsgObj(rawMessage: any): Promise<any>;
  getChatMessage(chatId: string, options?: any): Promise<ChatMessage[]>;
  getAllLabels(): Promise<any[]>;
  addOrRemoveLabels(contactId: string[], options?: any[]): Promise<any>;
  editLabel(labelId: string, name: string, color?: string | number): Promise<boolean>;
  deleteLabel(labelId: string): Promise<any>;
  createLabel(name: string, color?: string | number): Promise<any>;
  getLists(): Promise<WAListState | null>;
}
