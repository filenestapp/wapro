// WhatsApp Pro Service - Core WhatsApp API wrapper
import { ChatLastMessageIdMap, ChatMessage, ChatMessagesMap, EventMessageOptions, GroupInfo, messageSendResult, WAContact, type WAListState } from '../../src/types/whatsapp';
import { linkedIds, serializedId, withLinkedIds } from '../utils/contactIdentity';
import { summarizeWaitingChats, type WaitingChat } from '../utils/waitingChats';
import { debugLogger } from '../utils/debug';
import { getReadableServerName } from '../../src/utils/common';
import { compressImage } from '../utils/imageUtils';
import { Singleton } from '../utils/Singleton';
import { composerText } from '../utils/composerText';
import { serializeMessageKey } from '../utils/messageKey';
import { resolveCurrentAccountBusinessStatus } from '../utils/businessAccount';
import { postMessageToWindow } from '../utils/utils';
import { isSameChatId } from './message/autoReplyDecision.mjs';
import { findConversationComposeInput, isComposerOccupied } from './ui/translateButtonPlacement';
import { MediaCacheService } from './mediaCacheService';
import * as whatsappLists from './whatsappLists';
import { getCallLogMessageFields } from '../../src/utils/callLogMessage';
import { reconcileCallLogMessages } from '../../src/utils/callLogReconciliation';

// WhatsApp does not say whether its block list is loaded. This long after the start, an empty one is probably loaded, or surely.
const EMPTY_BLOCKLIST_WAIT_MS = 10_000;
const EMPTY_BLOCKLIST_SURE_MS = 60_000;
/** WhatsApp loads the chats in parts after its start and does not say when it is done. */
const CHATS_SURE_MS = 60_000;
const NO_CHATS_SURE_MS = 300_000;
// It does not say so about its labels either.
const LABELS_SURE_MS = 30_000;

/** WhatsApp Web refuses the quoted message with these, before it sends anything. */
const UNUSABLE_QUOTE = new Set(['msg_not_found', 'invalid_quoted_msg', 'quoted_msg_can_not_reply']);
const QUOTE_LOOKUP_MS = 10_000;

const contactIds = (contact: any): string[] => [contact?.id, contact?.phoneNumber, contact?.lid].map(serializedId).filter(Boolean);

export class WAProService extends Singleton<WAProService> {
  private isWAReady: boolean = false;
  private eventsInitialized: boolean = false;
  private readonly DEFAULT_CHAT_SYNC_MESSAGE_LIMIT = 50;
  private readonly MAX_CHAT_SYNC_MESSAGE_LIMIT = 200;
  private readonly CALL_LOG_RECONCILIATION_CACHE_MS = 5000;
  private callLogReconciliationCache: { expiresAt: number; count: number; logs: any[] } | null = null;
  private callLogReconciliationRequest: Promise<any[]> | null = null;
  private blocklistLoaded = false;
  private mainReadySince = 0;

  private methods: Map<string, boolean> = new Map();
  constructor() {
    super();
    this.methods = this.collectMethods();
  }

  private collectMethods(): Map<string, boolean> {
    const methods = new Map<string, boolean>();
    let proto = Object.getPrototypeOf(this);

    while (proto && proto !== Object.prototype) {
      Object.getOwnPropertyNames(proto)
        .filter(name => {
          const val = (this as any)[name];

          if (["constructor", "isReady", "setWAReadyState", "getMethod"].includes(name)) return false;
          if (name.startsWith("_")) return false;
          if (typeof val !== "function") return false;

          return true;
        })
        .forEach(name => methods.set(name, true));

      proto = Object.getPrototypeOf(proto);
    }
    return methods;
  }

  public getMethod(methodName: string): boolean {
    return this.methods.get(methodName) || false;
  }

  /**
   * Mapping of common WPP namespace/function combinations to internal methods
   * Format: "namespace.function" -> method name
   */
  private static readonly METHOD_MAPPING: Record<string, keyof WAProService> = {
    // Chat methods - send messages
    'chat.sendTextMessage': 'sendMessage',
    'chat.sendFileMessage': 'sendFileMessage',
    'chat.sendCatalogMessage': 'sendCatalogMessage',
    'chat.sendScheduledCallMessage': 'sendScheduledCallMessage',
    'chat.sendChargeMessage': 'sendChargeMessage',
    'chat.sendEventMessage': 'sendEventMessage',
    'chat.sendCreatePollMessage': 'sendCreatePollMessage',
    'chat.sendPixKeyMessage': 'sendPixKeyMessage',
    'chat.sendLocationMessage': 'sendLocationMessage',
    'chat.sendListMessage': 'sendListMessage',
    'chat.sendVCardContactMessage': 'sendVCardContactMessage',
    'chat.sendReactionToMessage': 'sendReactionToMessage',
    'chat.forwardMessages': 'forwardMessages',

    // Chat methods - chat operations
    'chat.pin': 'pinChat',
    'chat.unpin': 'pinChat', // Uses same method with isPin=false
    'chat.openChat': 'openChat',
    'chat.openChatBottom': 'openChat',
    'chat.openChatAt': 'openChat',
    'chat.setInputText': 'setInputText',
    'chat.getMessages': 'getChatMessage',
    'chat.list': 'getAllChat',
    'chat.get': 'getChat',
    'chat.getMessageById': 'getMessageById',
    'chat.downloadMedia': 'downloadMedia',

    // Message methods
    'message.getMedia': 'downloadMediaFromCache',

    // Contact methods
    'contact.get': 'getContact',
    'contact.list': 'getAllContacts',
    'contact.getProfilePictureUrl': 'getContactProfilePicture',
    'contact.getProfilePicThumb': 'getContactProfilePicture',
    'contact.getStatus': 'getContact',

    // Group methods
    'group.getParticipants': 'getGroupParticipants',
    'group.getParticipant': 'getGroupParticipants',

    // Labels
    'labels.getAllLabels': 'getAllLabels',
    'labels.addOrRemoveLabels': 'addOrRemoveLabels',
    'labels.editLabel': 'editLabel',
    'labels.deleteLabel': 'deleteLabel',
    'labels.addNewLabel': 'createLabel',

    // WhatsApp functions
    'whatsapp.functions.msgFindCallLog': 'getCallLogs',
    'whatsapp.getQuotedMsgObj': 'getQuotedMsgObj',
  };

  /**
   * Dynamic WPP method caller - execute arbitrary WPP namespace methods
   *
   *优先检查是否有对应的内部方法，如果有则调用内部方法，否则动态执行
   *
   * @param namespace - WPP namespace (e.g., 'chat', 'contact', 'function.chat')
   * @param functionName - Method name (e.g., 'sendTextMessage', 'sendRawMessage')
   * @param params - Method parameters as object
   * @returns Promise<any> - Method execution result
   *
   * @example
   * // Simple namespace call - will use internal sendMessage method
   * await this.callWPPMethod('chat', 'sendTextMessage', { chatId: 'xxx@c.us', text: 'Hello' })
   *
   * // Nested namespace call - will use dynamic execution
   * await this.callWPPMethod('function.chat', 'sendRawMessage', { chatId: 'xxx@c.us', text: 'Hello' })
   */
  public async callWPPMethod(namespace: string, functionName: string, params: Record<string, any> = {}): Promise<any> {
    try {
      // Build method path: namespace.function (e.g., "chat.sendTextMessage" or "function.chat.sendRawMessage")
      const methodPath = `${namespace}.${functionName}`;

      debugLogger.log('[WAProService] Calling WPP method:', methodPath, 'params:', params);

      // Check if there's a mapped internal method (优先使用内部方法)
      const mappedMethodName = WAProService.METHOD_MAPPING[methodPath];
      if (mappedMethodName && typeof (this as any)[mappedMethodName] === 'function') {
        debugLogger.log('[WAProService] Using mapped internal method:', mappedMethodName);

        // Map parameters to match internal method signature
        let internalParams: any[] = [];

        switch (mappedMethodName) {
          case 'sendMessage':
            // sendMessage(contactId, message, options)
            internalParams = [params.chatId, params.text, params.options];
            break;
          case 'forwardMessages':
            // forwardMessages(toChatId, messageIds, options)
            internalParams = [
              params.toChatId || params.chatId,
              params.msgsId || params.messageIds || params.messages,
              params.options,
            ];
            break;
          case 'sendFileMessage':
            // sendFileMessage(contactId, file, caption)
            internalParams = [params.chatId, params.file, params.caption];
            break;
          case 'sendReactionToMessage':
            // sendReactionToMessage(messageId, reaction)
            internalParams = [params.messageId, params.reaction];
            break;
          case 'pinChat':
            // pinChat(chatId, isPin)
            internalParams = [params.chatId, params.isPin];
            break;
          case 'openChat':
            // openChat(contactId, messageId)
            internalParams = [params.contactId, params.messageId];
            break;
          case 'setInputText':
            // setInputText(text, chatId)
            internalParams = [params.text, params.chatId];
            break;
          case 'getContact':
            // getContact(contactId)
            internalParams = [params.contactId];
            break;
          case 'getAllContacts':
            // getAllContacts()
            internalParams = [];
            break;
          case 'getContactProfilePicture':
            // getContactProfilePicture(contactId, full)
            internalParams = [params.contactId, params.full];
            break;
          case 'getGroupParticipants':
            // getGroupParticipants(groupId)
            internalParams = [params.groupId];
            break;
          case 'getCallLogs':
            // getCallLogs(count)
            internalParams = [params.count];
            break;
          case 'getAllChat':
            // getAllChat(options)
            internalParams = [params.options];
            break;
          case 'getChat':
            // getChat(chatId)
            internalParams = [params.chatId];
            break;
          case 'getChatMessage':
            // getChatMessage(chatId, options)
            internalParams = [params.chatId, params.options];
            break;
          case 'getMessageById':
            // getMessageById(messageId, parseQuoteMsg)
            internalParams = [params.messageId, params.parseQuoteMsg];
            break;
          case 'downloadMedia':
            // downloadMedia(message, blob, imageCompress, caption)
            internalParams = [params.message, params.blob, params.imageCompress, params.caption];
            break;
          case 'downloadMediaFromCache':
            // downloadMediaFromCache(message, options)
            internalParams = [params.messageId, params.options];
            break;
          case 'getAllLabels':
            // getAllLabels()
            internalParams = [];
            break;
          case 'addOrRemoveLabels':
            // addOrRemoveLabels(contactIds, options)
            internalParams = [params.contactIds, params.options];
            break;
          case 'editLabel':
            // editLabel(labelId, name, color)
            internalParams = [params.labelId, params.name, params.color];
            break;
          case 'deleteLabel':
            // deleteLabel(labelId)
            internalParams = [params.labelId];
            break;
          case 'createLabel':
            // createLabel(name, color)
            internalParams = [params.name, params.color];
            break;
          case 'getQuotedMsgObj':
            // getQuotedMsgObj(rawMessage)
            internalParams = [params.rawMessage];
            break;
          default:
            // For other methods, try to spread params as array
            internalParams = params ? Object.values(params) : [];
            break;
        }

        // Call the internal method
        const result = await (this as any)[mappedMethodName](...internalParams);
        debugLogger.log('[WAProService] Internal method result:', result);
        return result;
      }

      // No mapped method found - use dynamic execution (动态执行)
      debugLogger.log('[WAProService] No mapped method, using dynamic execution');

      // Access window.WPP and traverse the object tree to find the method
      const wpp = window.WPP;

      if (!wpp) {
        throw new Error('window.WPP is not available');
      }

      // Traverse the WPP object tree to find the method
      const pathParts = methodPath.split('.');
      let method: any = wpp;
      let pathString = 'window.WPP';

      for (const part of pathParts) {
        method = method?.[part];
        pathString += `.${part}`;

        if (method === undefined) {
          throw new Error(`WPP path not found: ${pathString}`);
        }
      }

      // Verify it's a function
      if (typeof method !== 'function') {
        throw new Error(`WPP.${pathString} is not a function`);
      }

      debugLogger.log('[WAProService] Executing WPP method dynamically:', pathString);

      // Execute with params as arguments (spread params object values)
      const args = params ? Object.values(params) : [];
      const result = await method(...args);

      debugLogger.log('[WAProService] WPP method result:', result);
      return result;

    } catch (error) {
      debugLogger.error('[WAProService] WPP method call failed:', error);
      throw error;
    }
  }

  // Check if WhatsApp is ready
  public isReady(): boolean {
    return this.isWAReady;
  }

  public setWAReadyState(ready: boolean): WAProService {
    this.isWAReady = ready;
    return this;
  }

  /** The user's own IDs: with the phone number, and the one without it that groups use for mentions. */
  public async getMyIds(): Promise<string[]> {
    const conn = window.WPP?.conn as any;
    return ['getMyUserId', 'getMyUserLid'].flatMap(method => {
      try {
        return serializedId(conn?.[method]?.()) || [];
      } catch {
        return []; // the account has none
      }
    });
  }

  // Get current user information
  public async getCurrentUser(): Promise<WAContact | null> {
    try {
      debugLogger.log('Getting current user ID...');

      // getMyUserId is synchronous, not async
      const userId = window?.WPP?.conn?.getMyUserId();

      if (!userId) {
        debugLogger.log('No user ID returned');
        return null;
      }

      debugLogger.log('Got user ID:', userId, 'getting contact info...');

      const contact = await Promise.race([
        window?.WPP?.contact?.get(userId._serialized),
        new Promise((_, reject) => setTimeout(() => reject(new Error('contact.get timeout')), 3000))
      ]) as any;

      if (!contact || typeof contact !== 'object') {
        debugLogger.log('No valid contact returned:', contact);
        return null;
      }

      debugLogger.log('Got contact info:', contact);
      const user = await this.convertContact(contact, undefined);
      try {
        user.isBusiness = await resolveCurrentAccountBusinessStatus(
          window.WPP,
          contact
        );
      } catch (error) {
        debugLogger.warn(
          'Failed to resolve the current account type from the profile API; using contact data:',
          error
        );
      }

      debugLogger.log('Successfully got current user:', user);
      return user;
    } catch (error) {
      debugLogger.error('Error getting current user:', error);
      return null;
    }
  }

  // Get contact information by ID
  public async getContact(contactId: string, chat?: any): Promise<WAContact | null> {
    try {
      debugLogger.log('Getting contact info for:', contactId);

      const contact = await window.WPP?.contact.get(contactId);

      if (!contact) {
        debugLogger.log('Contact not found:', contactId);
        return null;
      }

      return { ...await this.convertContact(contact, chat), isContactBlocked: await this.isBlockedPerson(contact) };
    } catch (error) {
      debugLogger.error('Error getting contact:', error);
      return null;
    }
  }

  // Get all contacts (optimized version without profile pictures)
  public async getAllContacts(): Promise<WAContact[]> {
    try {
      // Get all contacts from WPP
      const contacts = await window.WPP?.contact.list();

      if (!contacts) {
        return [];
      }

      const readChats = await window.WPP?.chat.list().catch((error: unknown) => {
        debugLogger.error('Error getting chats:', error);
        return undefined;
      });
      const allChats: any[] = readChats || [];
      const areChatsKnown = !!readChats && this.isReadyFor(allChats.length ? CHATS_SURE_MS : NO_CHATS_SURE_MS);
      const chatMap = new Map(allChats.map(chat => [chat.id._serialized, chat]));

      // Filter valid contacts
      const validContacts = contacts.filter(contact => contact.id && contact.id.user);

      // WhatsApp can report one person with two IDs. On all devices the same one is kept: the one with a chat,
      // otherwise the one with the phone number. With two chats WhatsApp shows two people, and both stay.
      const links = linkedIds(validContacts);
      const reportedIds = new Set(validContacts.map(contact => contact.id._serialized));
      const duplicateOf = (id: string) => {
        const other = links.get(id);
        return other && reportedIds.has(other) && !(chatMap.has(id) && chatMap.has(other)) ? other : undefined;
      };
      const isKept = ({ id }: any) => {
        const duplicate = duplicateOf(id._serialized);
        return !duplicate || chatMap.has(id._serialized) || (!chatMap.has(duplicate) && id.server === 'c.us');
      };

      // Skip profile picture fetching for better performance
      const convertedContacts = await Promise.all(validContacts.filter(isKept)
        .map(contact => this.convertContact(contact, chatMap.get(contact.id._serialized), false)));

      const blocked = this.findBlocked(validContacts);
      for (const contact of convertedContacts) {
        if (blocked) contact.isContactBlocked = blocked.isBlocked(contact.id);
        // It may have a chat that WhatsApp has not loaded yet.
        if (!areChatsKnown && !chatMap.has(contact.id)) contact.hasChat = undefined;
        // Also if there is none, so that a list that was saved before is replaced.
        contact.duplicateIds = [duplicateOf(contact.id)].filter(id => id !== undefined);
      }

      return convertedContacts;
    } catch (error) {
      debugLogger.error('getAllContacts() failed:', error);
      return [];
    }
  }

  // Get contact profile picture URL
  public async getContactProfilePicture(contactId: string, full?: boolean): Promise<string | null> {
    try {
      const result = await window.WPP?.contact.getProfilePictureUrl(contactId, full);
      return result || null;
    } catch (error) {
      debugLogger.error('Error getting profile picture:', error);
      return null;
    }
  }

  public async getCallLogs(count?: number): Promise<any[]> {
    try {
      const logs = await window.WPP?.whatsapp?.functions?.msgFindCallLog({ count: count || 50 });
      debugLogger.log('getCallLogs', logs);
      return logs || [];
    } catch (error) {
      debugLogger.error('Error getting call logs:', error);
      return [];
    }
  }
  /** */
  public async pinChat(chatId: string, isPin: boolean): Promise<{ pin: boolean }> {
    try {
      const result = await window.WPP?.chat.pin(chatId, isPin);
      return { pin: result?.pin || false };
    } catch (error) {
      debugLogger.error('Error pinning chat:', error);
      return { pin: false };
    }
  }

  // Get group participants
  public async getGroupParticipants(groupId: string): Promise<WAContact[]> {
    try {
      const participants = await window?.WPP?.group?.getParticipants(groupId);
      debugLogger.log('getGroupParticipants', groupId, participants);

      if (!Array.isArray(participants)) throw new Error('The group members are not available');

      // The same person can be saved with the other ID.
      const links = linkedIds(participants.map((participant: any) => participant?.contact || participant).filter(Boolean));

      // Use Promise.all to wait for all async operations
      const contactPromises = participants
        .filter(participant => participant)
        .map(async (participant: any) => {
          try {
            const rawContact = participant.contact || participant;
            debugLogger.log('participant', rawContact);
            // No pictures: that would be one request to WhatsApp per member.
            const contact = await this.convertContact(rawContact, undefined, false);
            contact.linkedId = links.get(contact.id);
            contact.isAdmin = !!participant.isAdmin;
            contact.isSuperAdmin = !!participant.isSuperAdmin;
            debugLogger.log('contact', contact);
            return contact;
          } catch (error) {
            debugLogger.error('Error converting participant contact:', error);
            return null;
          }
        });

      const result = await Promise.all(contactPromises);
      debugLogger.log('getGroupParticipants result:', result);
      return result.filter(contact => contact !== null);
    } catch (error) {
      debugLogger.error('Error getting group participants:', error);
      throw error;
    }
  }

  /**
   * What WhatsApp Web already knows about its groups, or about one of them. Nothing is asked for: a group that is not
   * loaded yet has no `role` and no `isMember`.
   */
  public async getGroups(groupId?: string): Promise<GroupInfo[]> {
    const chats: any[] = groupId
      ? [window.WPP?.chat?.get(groupId)].filter(Boolean)
      : await window.WPP!.chat.list({ onlyGroups: true, ignoreGroupMetadata: true });
    return chats.map(chat => {
      const data = chat.groupMetadata;
      const members = data?.participants;
      const count: number = members?.length ?? members?.getModelsArray?.().length ?? 0;
      const isMember = members?.iAmMember?.() ? true : count > 0 || chat.isReadOnly ? false : undefined;
      return {
        id: chat.id._serialized,
        isCommunity: !!data?.isParentGroup || data?.groupType === 'COMMUNITY',
        memberCount: count || Number(data?.size) || undefined,
        onlyAdminsSend: data ? !!data.announce : undefined,
        isMember,
        role: isMember ? (members.iAmSuperAdmin?.() ? 'owner' : members.iAmAdmin?.() ? 'admin' : 'member') : undefined,
      } as GroupInfo;
    });
  }

  public async forwardMessages(toChatId: string, messageIds: string[], options?: any): Promise<any[]> {
    debugLogger.log('[WAProService] Forwarding messages:', { toChatId, messageIds, options });
    try {
      if (!toChatId || !Array.isArray(messageIds) || messageIds.length === 0) {
        return [];
      }

      const result = await window.WPP?.chat.forwardMessages(toChatId, messageIds, options || {});
      debugLogger.log('[WAProService] Forward messages result:', result);
      return result || [];
    } catch (error) { 
      debugLogger.error('[WAProService] Error forwarding messages:', error);
      throw error;
    }
  }

  // Send text message
  public async sendMessage(contactId: string, message: string, options?: any): Promise<messageSendResult> {
    debugLogger.log('Sending message to:', contactId, 'with message:', message, options);
    try {
      // Use WPP to send message
      if (typeof message !== 'string') {
        return {
          messageSendResult: 'Message send failed, not string',
          ack: 0,
          id: '',
          t: 0
        };
      }

      if (typeof options?.quotedMsg === 'string') {
        // Looked up first: nothing has been sent yet, so whatever goes wrong here, the text can still go alone.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const lookup = await Promise.race<{ found?: unknown; error: any }>([
          Promise.resolve()
            .then(() => window.WPP?.chat.getMessageById(options.quotedMsg))
            .then(found => ({ found, error: 'msg_not_found' }), error => ({ error })),
          new Promise(resolve => { timer = setTimeout(() => resolve({ error: 'quote lookup timeout' }), QUOTE_LOOKUP_MS); }),
        ]);
        clearTimeout(timer);
        if (!lookup.found) {
          debugLogger.warn('[WAProService] Quoted message not found, sending without quote:', lookup.error);
          const sent = await this.sendMessage(contactId, message, { ...options, quotedMsg: undefined, quotedMsgPayload: undefined });
          return { ...sent, quotedMsgFallback: true, quotedMsgError: lookup.error instanceof Error ? lookup.error.message : String(lookup.error || '') };
        }
      }

      const quotedAttempted = !!(options && (options.quotedMsg || options.quotedMsgPayload));
      let result: any;
      try {
        result = await window.WPP?.chat.sendTextMessage(contactId, message, options);
      } catch (sendError: any) {
        if (quotedAttempted && UNUSABLE_QUOTE.has(sendError?.code)) {
          // Quoted message could not be resolved (e.g. message no longer in WhatsApp Web local cache).
          // Degrade to a plain message so the business flow is not blocked. After any other error the message
          // may have left already, so it is not sent a second time.
          debugLogger.error('[WAProService] Quoted message send failed, retrying without quote:', sendError);
          const fallbackOptions = { ...(options || {}), quotedMsg: undefined, quotedMsgPayload: undefined };
          result = await window.WPP?.chat.sendTextMessage(contactId, message, fallbackOptions);
          const fallbackResult = await this.buildMessageSendResult(result);
          return {
            ...fallbackResult,
            quotedMsgFallback: true,
            quotedMsgError: sendError instanceof Error ? sendError.message : String(sendError || ''),
          };
        }
        debugLogger.error('Error sending message:', sendError);
        return {
          messageSendResult: sendError as string || 'Unknown error',
          ack: 0,
          id: '',
          t: 0
        };
      }

      debugLogger.log('Message sent:', result);
      return this.buildMessageSendResult(result);
    } catch (error) {
      debugLogger.error('Error sending message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  private async buildMessageSendResult(result: any): Promise<messageSendResult> {
    if (!result) {
      return {
        messageSendResult: 'Message send failed',
        ack: 0,
        id: '',
        t: 0
      };
    }

    const sendMsgResult = await result.sendMsgResult;
    debugLogger.log('Message sent result:', sendMsgResult);
    return {
      ack: result.ack,
      messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
      id: result.id,
      t: sendMsgResult?.t || 0,
    };
  }

  // Send file message
  public async sendFileMessage(contactId: string, file: any, caption?: string): Promise<messageSendResult> {
    try {
      // Convert data URL to File object if needed
      let fileToSend = file;
      if (typeof file === 'object' && file.data && file.type && file.name) {
        // Convert base64 data URL to blob
        const response = await fetch(file.data);
        const blob = await response.blob();
        fileToSend = new File([blob], file.name, { type: file.type });
      }

      // Determine file type
      const getFileType = (file: any): string => {
        const mimeType = file.type.toLowerCase();

        if (mimeType.startsWith('image/')) {
          return 'image';
        }
        if (mimeType.startsWith('video/')) {
          return 'video';
        }
        if (mimeType.startsWith('audio/')) {
          return 'audio';
        }
        if (mimeType === 'application/pdf') {
          return 'document';
        }
        if (mimeType.includes('text/') ||
          mimeType.includes('application/msword') ||
          mimeType.includes('application/vnd.openxmlformats-officedocument') ||
          mimeType.includes('application/vnd.ms-excel') ||
          mimeType.includes('application/vnd.ms-powerpoint')) {
          return 'document';
        }

        // Fallback based on file extension
        const name = file.name.toLowerCase() || '';
        if (name.endsWith('.pdf')) return 'document';
        if (name.match(/\.(jpg|jpeg|png|gif|webp)$/)) return 'image';
        if (name.match(/\.(mp4|avi|mov|wmv)$/)) return 'video';
        if (name.match(/\.(mp3|wav|ogg)$/)) return 'audio';

        return 'document'; // Default fallback
      };

      // Use WPP to send file message
      const result = await window.WPP?.chat.sendFileMessage(contactId, fileToSend, {
        type: getFileType(fileToSend),
        caption: caption || '',
        filename: fileToSend.name,
        createChat: true
      });

      debugLogger.log('File message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'File message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending file message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Catalog message
  public async sendCatalogMessage(chatToSend: string, chatFromCatalog: string, opts: any): Promise<messageSendResult> {
    try {

      const result = await window.WPP?.chat.sendCatalogMessage?.(chatToSend, chatFromCatalog, opts);
      debugLogger.log('Catalog message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'Catalog message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending catalog message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Scheduled call message
  public async sendScheduledCallMessage(chatId: string, options: any): Promise<messageSendResult> {
    try {

      const result = await window.WPP?.chat.sendScheduledCallMessage?.(chatId, options);
      debugLogger.log('Scheduled call message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'Scheduled call message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending scheduled call message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Charge (order) message
  public async sendChargeMessage(chatId: string, items: any[], options?: any): Promise<messageSendResult> {
    try {

      const result = await window.WPP?.chat.sendChargeMessage?.(chatId, items, options);
      debugLogger.log('Charge message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'Charge message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending charge message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Event message
  public async sendEventMessage(chatId: string, options: EventMessageOptions): Promise<messageSendResult> {
    try {
      if (typeof options.callType !== undefined) {
        if (options.callType) {
          if (!(['voice', 'video'].includes(options.callType))) {
            delete options.callType;
          }
        } else {
          delete options.callType;
        }
      }
      const result = await window.WPP?.chat.sendEventMessage?.(chatId, options);
      debugLogger.log('Event message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'Event message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending event message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Create poll message (groups only)
  public async sendCreatePollMessage(chatId: string, name: string, choices: string[], options?: any): Promise<messageSendResult> {
    try {
      const result = await window.WPP?.chat.sendCreatePollMessage?.(chatId, name, choices, options || {});
      debugLogger.log('Poll message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'Poll message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending poll message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // PIX key message
  public async sendPixKeyMessage(chatId: string, params: any, options?: any): Promise<messageSendResult> {
    try {
      const result = await window.WPP?.chat.sendPixKeyMessage?.(chatId, params, options);
      debugLogger.log('PIX key message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'PIX key message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending PIX key message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Location message
  public async sendLocationMessage(chatId: string, options: any): Promise<messageSendResult> {
    try {

      const result = await window.WPP?.chat.sendLocationMessage?.(chatId, options);
      debugLogger.log('Location message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'Location message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending location message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // List message
  public async sendListMessage(chatId: string, options: any): Promise<messageSendResult> {
    try {
      debugLogger.log('Sending list message:', chatId, options);
      const result = await window.WPP?.chat.sendListMessage?.(chatId, options);
      debugLogger.log('List message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'List message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending list message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // VCard contact message
  public async sendVCardContactMessage(chatId: string, contacts: any, options?: any): Promise<messageSendResult> {
    try {
      const result = await window.WPP?.chat.sendVCardContactMessage?.(chatId, contacts, options);
      debugLogger.log('VCard message sent:', result);

      if (!result) {
        return {
          messageSendResult: 'VCard message send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const sendMsgResult = await result.sendMsgResult;
      debugLogger.log('Message sent result:', sendMsgResult);
      return {
        ack: result.ack,
        messageSendResult: sendMsgResult?.messageSendResult || 'Message send no result',
        id: result.id,
        t: sendMsgResult?.t || 0,
      }
    } catch (error: any) {
      debugLogger.error('Error sending VCard message:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Reaction to message
  public async sendReactionToMessage(messageId: string, reaction: string | false | null): Promise<messageSendResult> {
    try {
      if (!this.isReady()) {
        return {
          messageSendResult: 'WAPro is not ready',
          ack: 0,
          id: '',
          t: 0
        };
      }

      const result = await window.WPP?.chat.sendReactionToMessage?.(messageId, reaction);
      debugLogger.log('Reaction sent:', result);

      if (!result) {
        return {
          messageSendResult: 'Reaction send failed',
          ack: 0,
          id: '',
          t: 0
        };
      }

      return {
        messageSendResult: result.sendMsgResult || 'success',
        ack: 1,
        id: '',
        t: 0
      };
    } catch (error: any) {
      debugLogger.error('Error sending reaction:', error);
      return {
        messageSendResult: error as string || 'Unknown error',
        ack: 0,
        id: '',
        t: 0
      };
    }
  }

  // Open chat
  public async openChat(contactId: string, messageId?: string): Promise<any> {
    try {
      if (messageId) {
        const result = await window.WPP?.chat.openChatAt?.(contactId, messageId);
        return result;
      }
      const result = await window.WPP?.chat.openChatBottom?.(contactId);
      return result;
    } catch (error) {
      debugLogger.error('Error opening chat:', error);
      return null;
    }
  }

  /**
   * Puts a text into the box of the open chat, only if this is the chat, the box is empty and it is not too late.
   * All in one step: the caller asks from another place, and meanwhile the person can have typed something.
   */
  public async fillEmptyInput(text: string, chatId: string, until: number): Promise<any> {
    const chat = window.WPP?.chat?.getActiveChat?.();
    const editor = findConversationComposeInput();
    if (!editor || Date.now() >= until || !isSameChatId(chat?.id?._serialized, chatId)) return false;
    if (isComposerOccupied(editor)) return 'OCCUPIED';
    // With an ID, WhatsApp would look for the chat first and write later.
    return this.setInputText(text);
  }

  // Set input text
  public async setInputText(text: string, chatId?: string): Promise<any> {
    try {
      return await window.WPP?.chat.setInputText(text, chatId);
    } catch (error) {
      debugLogger.error('Error setting input text:', error);
      // const span = document.querySelector('footer span.selectable-text.copyable-text') as HTMLSpanElement;
      // if (span) {
      //   span.innerText = text;
      // }
      // This box belongs to the open chat.
      if (chatId && chatId !== await this.getActiveChatId().catch(() => null)) return null;
      const input = document.querySelector('footer div[contenteditable="true"]') as HTMLDivElement;
      if (input) {
        input.focus();
        input.textContent = text;
        input.dispatchEvent(new InputEvent("input", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
        return true;
      }
      return null;
    }
  }

  /** Takes a text we have shown in the box of a chat away again, also if another chat is open. What the user has written stays. */
  public async removeInputText(text: string, chatId: string): Promise<void> {
    const chat: any = window.WPP?.chat?.get?.(chatId);
    const isOpen = isSameChatId(window.WPP?.chat?.getActiveChat?.()?.id?._serialized, chatId);
    const editor = isOpen ? findConversationComposeInput() : null;
    // A mention, for example, would be lost with a new text. Without a box, during a recording for example, WhatsApp keeps the text.
    if (editor?.querySelector('img:not([alt]), [contenteditable="false"]')) return;
    const written = editor ? composerText(editor) : String(chat?.getComposeContents?.()?.text ?? '');
    // Without an ID it is written at once, see fillEmptyInput.
    if (written.includes(text)) await this.setInputText(written.replace(text, '').trimStart(), isOpen ? undefined : chatId);
  }

  // Get message by ID
  public async getMessageById(messageId: string, parseQuoteMsg: boolean = true): Promise<ChatMessage | null> {
    try {
      const message = await window.WPP?.chat.getMessageById?.(messageId);

      // Check if message exists before processing
      if (!message) {
        debugLogger.warn('Message not found:', messageId);
        return null;
      }

      return this.getCleanedMessage(message, parseQuoteMsg);
    } catch (error) {
      debugLogger.error('Error getting message by ID:', error);
      return null;
    }
  }

  private isReadyFor(ms: number): boolean {
    if (!this.mainReadySince && window.WPP?.conn?.isMainReady?.()) this.mainReadySince = Date.now();
    return this.mainReadySince > 0 && Date.now() - this.mainReadySince >= ms;
  }

  /** The IDs in WhatsApp's block list, or null while it is not loaded. Until then nobody looks blocked. */
  private readBlocklist(): Set<string> | null {
    const ids = window.WPP?.blocklist?.all?.();
    if (!Array.isArray(ids)) return null;
    this.blocklistLoaded ||= ids.length > 0 || this.isReadyFor(EMPTY_BLOCKLIST_SURE_MS);
    return this.blocklistLoaded ? new Set(ids.map(serializedId).filter(Boolean)) : null;
  }

  /** Whether the user has blocked a contact under any of its IDs, or undefined if WhatsApp does not say yet. */
  private isBlocked(contact: any, blocklist = this.readBlocklist()): boolean | undefined {
    if (contact?.isContactBlocked) return true;
    return blocklist ? contactIds(contact).some(id => blocklist.has(id)) : undefined;
  }

  /**
   * The IDs of the blocked ones of these contacts and of the same persons, or null if WhatsApp does not say yet.
   * `isBlocked` is undefined if it does not say it of this one.
   */
  private findBlocked(contacts: any[]): { ids: Set<string>; unsure: Set<string>; isBlocked: (id: string) => boolean | undefined } | null {
    const blocklist = this.readBlocklist();
    if (!blocklist) return null;
    const blocked = contacts.filter(contact => this.isBlocked(contact, blocklist));
    const listed = window.WPP?.blocklist?.all?.() ?? [];
    const { ids, unsure } = withLinkedIds([...blocklist, ...blocked.flatMap(contactIds)], [...listed.map(id => ({ id })), ...contacts]);
    return { ids, unsure, isBlocked: id => (unsure.has(id) ? undefined : ids.has(id)) };
  }

  /** Like isBlocked(), but also finds a contact that is blocked under another ID of the same person. */
  private async isBlockedPerson(contact: any): Promise<boolean | undefined> {
    const isBlocked = this.isBlocked(contact);
    if (isBlocked !== false || !this.readBlocklist()?.size) return isBlocked;
    const blocked = this.findBlocked([...await window.WPP?.contact.list() ?? [], contact]);
    return blocked?.isBlocked(serializedId(contact.id));
  }

  /**
   * Whether the person with this ID, or with one that WhatsApp links with it, is blocked.
   * Undefined while the list is not loaded, or if WhatsApp does not say clearly which IDs belong together.
   */
  public async isContactBlocked(id: string): Promise<boolean | undefined> {
    const contact = await Promise.resolve(window.WPP?.contact.get(id)).catch(() => undefined);
    return this.isBlockedPerson(contact ?? { id });
  }

  /**
   * The IDs of all blocked contacts. Waits a little for the block list, and returns null if WhatsApp does not say.
   * An empty list is not sure while it may still be loading. Of the `unsure` ones it does not say it now.
   */
  public async getBlockedContacts(): Promise<{ ids: string[]; isSure: boolean; unsure: string[] } | null> {
    const isEmpty = () => window.WPP?.blocklist?.all?.()?.length === 0 && this.isReadyFor(EMPTY_BLOCKLIST_WAIT_MS);
    for (let i = 0; i < 30 && !this.readBlocklist() && !isEmpty(); i++) await new Promise(resolve => setTimeout(resolve, 500));
    const blocked = this.findBlocked(await window.WPP?.contact.list() ?? []);
    if (blocked) return { ids: [...blocked.ids], isSure: true, unsure: [...blocked.unsure] };
    return isEmpty() ? { ids: [], isSure: false, unsure: [] } : null;
  }

  // Download media
  public async downloadMedia(message: ChatMessage, blob: boolean, imageCompress: boolean, caption: boolean): Promise<string | Blob> {
    // let message = rawMessage
    // if (typeof rawMessage === 'string') {
    //   message = await window.WPP?.chat?.getMessageById(rawMessage);
    // }

    // Handle media messages with timeout and fallback
    let messageBody = '';
    // debugLogger.log('WPP Bridge: Downloading media for message:', message.serialized, message.type, message.mediaKey);
    if (message.isMedia && message.serialized && message.type !== 'chat') {
      try {
        // Add timeout to prevent hanging downloads
        // Try different download methods based on WPP version
        if (typeof window.WPP?.chat?.downloadMedia === 'function') {
          // debugLogger.log('WPP Bridge: Downloading media for message:', message.serialized);

          // Add timeout to prevent hanging downloads
          const downloadPromise = window.WPP.chat.downloadMedia(message.serialized);
          const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => reject(new Error('Media download timeout')), 30000);
          });

          try {
            const mediaBlob = await Promise.race([downloadPromise, timeoutPromise]);

            if (mediaBlob && mediaBlob.size > 0) {
              // Compress images before converting to base64
              if (message.type === 'image' && imageCompress) {
                debugLogger.log('WPP Bridge: Compressing image for message:', message.serialized);
                const compressedBlob = await compressImage(mediaBlob);
                if (blob) {
                  // Return Blob URL for efficient memory usage
                  messageBody = URL.createObjectURL(compressedBlob);
                  debugLogger.log('WPP Bridge: Created Blob URL:', messageBody);
                } else {
                  messageBody = await window.WPP?.util?.blobToBase64(compressedBlob) || '';
                }
              } else {
                // For non-image media or when compression is disabled, use original
                if (blob) {
                  // Return Blob URL for efficient memory usage
                  messageBody = URL.createObjectURL(mediaBlob);
                  debugLogger.log('WPP Bridge: Created Blob URL:', messageBody);
                } else {
                  messageBody = await window.WPP?.util?.blobToBase64(mediaBlob) || '';
                }
              }
            } else {
              throw new Error('Empty or invalid media blob');
            }
          } catch (downloadError) {
            debugLogger.warn('WPP Bridge: Media download failed or timed out for message:', message.serialized, downloadError);
            // Use fallback text instead of blocking
            if (caption) {
              messageBody = message.caption || `[${message.type.toUpperCase()}]`;
            }
          }
        } else {
          // WPP download function not available, use fallback
          if (caption) {
            messageBody = message.caption || `[${message.type.toUpperCase()}]`;
          }
        }
      } catch (mediaError) {
        debugLogger.warn('WPP Bridge: Media processing error for message:', message.serialized, mediaError);
        // Fallback to caption or media type indicator
        // messageBody = message.caption || `[${message.type.toUpperCase()}]`;
      }
    }

    return messageBody;
  }

  // Download media with caching support (R2 cache)
  // Uses MediaCacheService for efficient caching and URL generation
  public async downloadMediaFromCache(
    message: ChatMessage | string,
    options: {
      blob?: boolean;
      imageCompress?: boolean;
      caption?: boolean;
      cacheExpiryHours?: number;
    } = {}
  ): Promise<{ url: string; fromCache: boolean; error?: string }> {
    try {
      debugLogger.log('[WAProService] downloadMediaFromCache called for message:', message, 'options:', options);

      // Ensure MediaCacheService is initialized
      const mediaCacheService = MediaCacheService.getInstance();

      // Call MediaCacheService.downloadMedia with caching support
      if (typeof message == 'string') {
        message = await this.getMessageById(message, false) || '';
      }
      if (!message) {
        return {
          url: '',
          fromCache: false,
          error: 'message not found'
        };
      }
      const result = await mediaCacheService.downloadMedia(message as ChatMessage, options);

      debugLogger.log('[WAProService] Media download result:', result);

      return result;
    } catch (error) {
      debugLogger.error('[WAProService] Error in downloadMediaFromCache:', error);
      return {
        url: '',
        fromCache: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  // Get quoted message object
  public async getQuotedMsgObj(rawMessage: any): Promise<ChatMessage | null> {
    try {
      const quotedMsgId = this.getQuotedMessageId(rawMessage);
      if (!quotedMsgId) {
        return null;
      }
      if (typeof window.WPP?.whatsapp?.getQuotedMsgObj === 'function') {
        const message = await window.WPP?.whatsapp?.getQuotedMsgObj(rawMessage);

        // Check if message exists before processing
        if (!message) {
          debugLogger.warn('getQuotedMsgObj: quoted message not found');
          return null;
        }

        return this.getCleanedMessage(message, false);
      }
      return await this.getMessageById(quotedMsgId, false);
    } catch (error) {
      debugLogger.error('Error getting quoted message:', error);
      return null;
    }
  }

  private getQuotedMessageId(rawMessage: any): string {
    if (!rawMessage) {
      return '';
    }
    return rawMessage?.quotedMsgId?._serialized
      || rawMessage?.quotedMsgKey?._serialized
      || (typeof rawMessage?.quotedMsgId === 'string' ? rawMessage.quotedMsgId : '')
      || (typeof rawMessage?.quotedMsgKey === 'string' ? rawMessage.quotedMsgKey : '');
  }

  public async getAllChat(options?: any): Promise<any[]> {
    try {
      const chats = await window.WPP?.chat.list(options);
      debugLogger.log('WPP Bridge: Retrieved chats:', chats);
      return chats || [];
    } catch (error) {
      debugLogger.error('Error getting chats:', error);
      return [];
    }
  }

  /** Chats whose last message is from the customer, longest wait first. */
  public async getWaitingChats(limit?: number): Promise<WaitingChat[]> {
    try {
      const chats = await window.WPP?.chat.list({ onlyUsers: true });
      return summarizeWaitingChats(chats || [], Math.floor(Date.now() / 1000), limit);
    } catch (error) {
      debugLogger.error('Error getting waiting chats:', error);
      return [];
    }
  }

  public async getChat(chatId: string): Promise<any> {
    try {
      const chats = await window.WPP?.chat.get(chatId);
      debugLogger.log('WPP Bridge: Retrieved chats:', chats);
      return chats || [];
    } catch (error) {
      debugLogger.error('Error getting chats:', error);
      return [];
    }
  }

  // Get chat messages
  public async getChatMessage(chatId: string, options?: any, parseQuoteMsg: boolean = true): Promise<ChatMessage[]> {
    try {
      debugLogger.log('WPP Bridge: Getting messages for chat:', chatId, 'with options:', options);
      let messages;
      if (options) {
        messages = await window.WPP?.chat.getMessages(chatId, options);
      } else {
        messages = await window.WPP?.chat.getMessages(chatId);
      }
      debugLogger.log('WPP Bridge: Retrieved messages:', messages);

      if (!Array.isArray(messages)) {
        throw new Error('Messages is not an array');
      }

      // const myId = window.WPP.conn.getMyId();

      // Clean messages data for serialization with error resilience
      debugLogger.log(`WPP Bridge: Processing ${messages.length} messages...`);
      const cleanMessages = await Promise.allSettled(
        messages
          .filter(message => message != null) // Filter out null/undefined messages
          .map(async message => {
            return this.getCleanedMessage(message, parseQuoteMsg);
          })
      );

      // Filter successful results and extract values
      const successfulMessages = cleanMessages
        .filter(result => result.status === 'fulfilled')
        .map(result => result.value);

      const failedCount = cleanMessages.length - successfulMessages.length;
      if (failedCount > 0) {
        debugLogger.warn(`WPP Bridge: ${failedCount} messages failed to process, continuing with ${successfulMessages.length} successful messages`);
      }

      debugLogger.log(`WPP Bridge: Successfully processed ${successfulMessages.length}/${messages.length} messages`);

      const callLogMessageCount = successfulMessages.filter(message => message.type === 'call_log').length;
      if (callLogMessageCount === 0) {
        return successfulMessages;
      }

      const callLogs = await this.getCallLogsForReconciliation(callLogMessageCount);
      const reconciledMessages = reconcileCallLogMessages(successfulMessages, callLogs);
      const reconciledCount = reconciledMessages.reduce(
        (count, message, index) => count + (message !== successfulMessages[index] ? 1 : 0),
        0
      );
      if (reconciledCount > 0) {
        debugLogger.log('[CallLogReconciliation] Updated chat call outcomes from device call logs', {
          requestedMessages: callLogMessageCount,
          reconciledMessages: reconciledCount,
        });
      }
      return reconciledMessages;
    } catch (error) {
      debugLogger.error('WPP Bridge: Error getting chat messages:', error);
      throw error;
    }
  }

  private async getCallLogsForReconciliation(messageCount: number): Promise<any[]> {
    const now = Date.now();
    const count = Math.min(200, Math.max(50, messageCount * 10));
    if (
      this.callLogReconciliationCache &&
      this.callLogReconciliationCache.expiresAt > now &&
      this.callLogReconciliationCache.count >= count
    ) {
      return this.callLogReconciliationCache.logs;
    }

    if (!this.callLogReconciliationRequest) {
      this.callLogReconciliationRequest = this.getCallLogs(count)
        .then(logs => {
          this.callLogReconciliationCache = {
            expiresAt: Date.now() + this.CALL_LOG_RECONCILIATION_CACHE_MS,
            count,
            logs,
          };
          return logs;
        })
        .finally(() => {
          this.callLogReconciliationRequest = null;
        });
    }

    return this.callLogReconciliationRequest;
  }

  /** The labels or lists of the account with their chats, or null while WhatsApp may still be loading them. */
  public async getLists(expectedNumber: string, revision?: string): Promise<WAListState | { unchanged: true } | null> {
    if (!whatsappLists.isAccount(expectedNumber) || !this.isReadyFor(LABELS_SURE_MS)) return null;
    const store = window.WPP?.whatsapp?.LabelStore;
    const state = whatsappLists.readLists(revision);
    if (!state || 'unchanged' in state) return state;
    const links = linkedIds(await window.WPP!.contact.list());
    if (!whatsappLists.isAccount(expectedNumber) || store !== window.WPP?.whatsapp?.LabelStore) return null;
    const linked = Object.fromEntries(state.chatIds.flatMap(id => {
      const other = links.get(id);
      return other ? [[id, other], [other, id]] : [];
    }));
    return { ...state, linked };
  }

  public getListName(listId: string, expectedNumber: string): string | null {
    if (!whatsappLists.isAccount(expectedNumber) || !this.isReadyFor(LABELS_SURE_MS)) return null;
    const label = window.WPP?.whatsapp?.LabelStore?.get?.(listId);
    return label?.isActive === false ? null : label?.name?.trim() ?? null;
  }

  public changeList(listId: string, add: string[], remove: string[], expectedNumber = '') {
    return whatsappLists.changeList(listId, add, remove, expectedNumber);
  }

  public createList(name: string, color?: string | number, expectedNumber = '') {
    return whatsappLists.createList(name, color, expectedNumber);
  }

  public renameList(listId: string, name: string, expectedNumber = '') {
    return whatsappLists.renameList(listId, name, expectedNumber);
  }

  public deleteList(listId: string, expectedNumber = '', requested?: { name: string; chats: string[] }) {
    return whatsappLists.deleteList(listId, expectedNumber, requested);
  }

  // For plugins and flows, only on Business accounts
  public async getAllLabels(): Promise<any[]> {
    try {
      const labels = await window.WPP?.labels.getAllLabels();
      debugLogger.log('Retrieved WhatsApp labels:', labels);

      if (!labels) return [];

      return labels.map(label => ({
        id: this.safeValue(label.id),
        name: this.safeValue(label.name),
        color: this.safeValue(label.color),
        colorHex: this.safeValue(label.hexColor),
        predefinedId: this.safeValue(label.predefinedId)
      }));
    } catch (error) {
      debugLogger.error('Error getting WhatsApp labels:', error);
      return [];
    }
  }

  public async addOrRemoveLabels(contactIds: string[], options?: any[]): Promise<any> {
    try {
      return await window.WPP?.labels?.addOrRemoveLabels?.(contactIds, options);
    } catch (error) {
      debugLogger.error('Error adding/removing labels:', error);
      return false;
    }
  }

  public async editLabel(labelId: string, name: string, color?: string | number): Promise<boolean> {
    try {
      debugLogger.log('Editing WhatsApp label:', labelId, name, color);
      await window.WPP?.labels.editLabel(labelId, { ...(name && { name }), ...(color != null && { labelColor: color }) });
      return true;
    } catch (error) {
      debugLogger.error('Error editing label:', error);
      return false;
    }
  }

  public async deleteLabel(labelId: string): Promise<boolean> {
    try {
      debugLogger.log('Deleting WhatsApp label:', labelId);
      await window.WPP?.labels.deleteLabel(labelId);
      return true;
    } catch (error) {
      debugLogger.error('Error deleting label:', error);
      return false;
    }
  }

  public async createLabel(name: string, color?: string | number): Promise<boolean> {
    try {
      debugLogger.log('Creating WhatsApp label:', name, color);

      if (color !== undefined) {
        return await window.WPP?.labels.addNewLabel(name, { labelColor: color });
      }
      return await window.WPP?.labels.addNewLabel(name);
    } catch (error) {
      debugLogger.error('Error creating label:', error);
      return false;
    }
  }

  // Debug WPP state
  public debugWPPState(): void {
    debugLogger.log('=== WPP Debug State ===');
    debugLogger.log('window.WPP:', !!window.WPP);
    if (window.WPP) {
      debugLogger.log('WPP keys:', Object.keys(window.WPP));
      debugLogger.log('WPP.conn:', !!window.WPP.conn);
      debugLogger.log('WPP.contact:', !!window.WPP.contact);
      debugLogger.log('WPP.chat:', !!window.WPP.chat);
      debugLogger.log('WPP.labels:', !!window.WPP.labels);
      debugLogger.log('WPP.ev:', !!window.WPP.ev);
      debugLogger.log('WPP.isReady:', window.WPP.isReady);
      debugLogger.log('WPP.isFullReady:', window.WPP.isFullReady);
    }
  }

  public async getAllChatsHistoryMessages(
    timestamp?: number,
    lastMessageIdMap?: ChatLastMessageIdMap,
    excludeMessageIds?: Record<string, boolean>,
    options?: { maxMessagesPerChat?: number; parseQuoteMsg?: boolean }
  ): Promise<ChatMessagesMap> {
    const chats = await this.getAllChat();
    // debugLogger.log("all chat list", chats, lastMesageIdMap, excludeMessageIds);
    const historyMessages: ChatMessagesMap = {};
    const maxMessagesPerChat = this.normalizeChatSyncLimit(options?.maxMessagesPerChat);
    const parseQuoteMsg = options?.parseQuoteMsg ?? false;
    for (const chat of chats) {
      if (chat && chat.previewMessage && chat.previewMessage.timestamp < (timestamp || 0)) {
        continue;
      }
      let option = {};
      const lastMessageEntry = lastMessageIdMap?.[chat.id._serialized] as any;
      const lastMessageId = typeof lastMessageEntry === 'string'
        ? lastMessageEntry
        : lastMessageEntry?.messageId || lastMessageEntry?.id;
      if (lastMessageId) {
        option = {
          count: maxMessagesPerChat,
          direction: 'after',
          id: lastMessageId
        };
      } else {
        option = {
          count: maxMessagesPerChat
        };
      }

      const messages = await this.getChatMessage(chat.id._serialized, option, parseQuoteMsg);
      const filteredMessages = excludeMessageIds
        ? messages.filter(message => !excludeMessageIds[message.id] && !excludeMessageIds[message.serialized])
        : messages;
      // debugLogger.log("all chat list", messages);
      // debugLogger.log('WPP Bridge: Retrieved messages:', filteredMessages);
      historyMessages[chat.id._serialized] = filteredMessages;
    }
    return historyMessages
  }

  private normalizeChatSyncLimit(limit?: number): number {
    const parsed = Number(limit);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return this.DEFAULT_CHAT_SYNC_MESSAGE_LIMIT;
    }
    return Math.min(Math.floor(parsed), this.MAX_CHAT_SYNC_MESSAGE_LIMIT);
  }

  // Helper methods
  private safeValue(value: any, defaultValue: any = null): any {
    try {
      if (value === null || value === undefined) return defaultValue;
      if (typeof value === 'function') return defaultValue;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return value;
      }
      if (typeof value === 'object') {
        try {
          JSON.stringify(value);
          return value;
        } catch (e) {
          debugLogger.warn('WPP Bridge: Non-serializable value found:', typeof value, e);
          return defaultValue;
        }
      }
      return defaultValue;
    } catch (e) {
      debugLogger.warn('WPP Bridge: Non-serializable value found:', typeof value, e);
      return defaultValue;
    }
  }

  public async getCleanedMessage(message: any, parseQuoteMsg: boolean = true): Promise<ChatMessage> {
    // Defensive check: ensure message exists
    if (!message) {
      debugLogger.warn('getCleanedMessage: message is null or undefined');
      return {
        id: 'unknown',
        serialized: '',
        type: 'chat',
        body: 'Message not available',
        timestamp: Date.now(),
        t: Date.now(),
        from: '',
        chatId: '',
        fromMe: false,
        isFromMe: false,
        isMedia: false
      } as ChatMessage;
    }

    debugLogger.log('WPP Bridge: Cleaning message:', message.id, message.toJSON(), message);
    let isMedia = false;
    if (['image', 'video', 'audio', 'document', 'ptt', 'album'].includes(message.type)) {
      isMedia = true;
    // } else if (message.mediaKey) {
    //   isMedia = true;
    }
    try {
      let messageBody = message.body || '';
      const serializedMessageId = serializeMessageKey(message.id);
      const serializedQuotedMessageId = serializeMessageKey(message.quotedMsgKey);

      let messageData = {
        id: serializedMessageId,
        serialized: serializedMessageId,
        type: message.type,
        body: messageBody,
        caption: message.caption || '',
        timestamp: message.t,
        t: message.t,
        from: message.senderObj?.id?._serialized || '',
        chatId: message.chat?.id?._serialized || message.from?._serialized,
        to: message.to?._serialized,
        fromMe: message.id?.fromMe || false,
        author: message.author?._serialized || message.from?._serialized,
        pushname: message.pushname || '',
        notifyName: message.notifyName || '',
        verifiedName: message.verifiedName,

        // Message metadata (with safe access)
        ack: message.ack,
        star: message.star,
        broadcast: message.broadcast || false,
        forwarded: message.isForwarded || false,
        forwardingScore: message.forwardingScore || 0,
        isStarred: message.isStarred || false,
        hasMedia: isMedia,
        mediaKey: message.mediaKey,
        mimetype: message.mimetype,
        filename: message.filename,
        filesize: message.size || message.filesize || 0,

        // Location
        lat: message.lat,
        lng: message.lng,
        loc: message.loc,
        accuracy: message.accuracy,
        speed: message.speed,
        degrees: message.degrees,

        // Quoted/Reply context (with safe access)
        quotedMsgId: serializedQuotedMessageId || '',

        // Group context (with safe access)
        isGroupMsg: message.isGroupMsg,
        participant: message.id?.participant?._serialized || '',
        // Plain copies: the objects of WhatsApp may hold what cannot be sent to the content script.
        mentionedJidList: (message.mentionedJidList || []).map((id: any) =>
          (typeof id === 'string' ? id : { user: id?.user, server: id?.server, _serialized: id?._serialized })),

        // Business context (with safe access)
        bizPrivacyStatus: message.bizPrivacyStatus,

        // System messages
        subtype: message.subtype,

        isFromMe: message.id?.fromMe || false,
        isMedia: isMedia,
        hasReaction: message.hasReaction ? true : false,
        isForwarded: message.forwarded ? true : false,
        album: [], // Initialize album array for album-type messages
        list: message.list,
        listResponse: message.listResponse,
        eventDescription: message.eventDescription,
        eventEndTime: message.eventEndTime,
        eventExtraGuestsAllowed: message.eventExtraGuestsAllowed,
        eventInvalidated: message.eventInvalidated,
        eventIsScheduledCall: message.eventIsScheduledCall,
        eventJoinLink: message.eventJoinLink,
        eventLocation: message.eventLocation,
        eventName: message.eventName,
        eventStartTime: message.eventStartTime,
        filehash: message.filehash || '',
        duration: message.duration || 0,
        ...getCallLogMessageFields(message),

      } as ChatMessage;

      debugLogger.log('WPP Bridge: Cleaned message:', messageData);

      if (messageData.quotedMsgId && parseQuoteMsg) {
        const quotedMsg = await this.getQuotedMsgObj(message) || await this.getMessageById(messageData.quotedMsgId, false);
        if (quotedMsg) {
          messageData.quotedMsg = quotedMsg;
        }
      }

      if ('album' == message.type) {
        if (message.$MsgImpl$p_1 && message.$MsgImpl$p_1._models) {
          let start = false;
          // Files of blocked contacts are not uploaded.
          const mayUpload = await this.isBlockedPerson(message.chat?.contact ?? { id: messageData.chatId }) === false;
          for (const item of message.$MsgImpl$p_1._models) {
            if (item.rowId == message.rowId) {
              start = true;
              continue;
            }
            if (start) {
              if (item.viewMode == 'MEDIA_ALBUM') {
                const itemMessage = await this.getCleanedMessage(item, false);
                let mediaUrl = '';
                if (itemMessage.isMedia && mayUpload) {
                  try {
                    // Use cached download method
                    const result = await MediaCacheService.getInstance().downloadMedia(itemMessage);
                    mediaUrl = result.url;
                    debugLogger.log('Album media downloaded (with cache):', itemMessage.id, mediaUrl);
                  } catch (mediaError) {
                    debugLogger.warn('Failed to download album media:', itemMessage.id, mediaError);
                  }
                }
                messageData.album.push({
                  id: serializeMessageKey(item.id) || 'unknown',
                  type: item.type || 'chat',
                  url: mediaUrl
                });
              } else {
                break;
              }
            }
          }
        }
        // if (message.collection && message.collection._models) {
        //   for (const item of message.collection._models) {
        //     if ('album' == item.type) {
        //       continue;
        //     }
        //     if (item.quotedStanzaID != '' && item.quotedStanzaID === message.quotedStanzaID) {
        //       // Download media for album item to get URL (with caching)
        //       const itemMessage = await this.getCleanedMessage(item, false);
        //       let mediaUrl = '';
        //       if (itemMessage.isMedia) {
        //         try {
        //           // Use cached download method
        //           const result = await MediaCacheService.getInstance().downloadMedia(itemMessage);
        //           mediaUrl = result.url;
        //           debugLogger.log('Album media downloaded (with cache):', itemMessage.id, mediaUrl);
        //         } catch (mediaError) {
        //           debugLogger.warn('Failed to download album media:', itemMessage.id, mediaError);
        //         }
        //       }

        //       messageData.album.push({
        //         id: item.id?._serialized || item.id || 'unknown',
        //         type: item.type || 'chat',
        //         url: mediaUrl
        //       });
        //     } else {

        //     }
        //   }
        // }
      }
      return messageData;
    } catch (e) {
      debugLogger.warn('WPP Bridge: Error serializing message:', e);
      const serializedMessageId = serializeMessageKey(message.id);
      return {
        id: serializedMessageId || 'unknown',
        serialized: serializedMessageId || 'unknown',
        type: message.type || 'chat',
        body: message.body || 'Error parsing message',
        timestamp: message.timestamp || message.t || Date.now(),
        from: message.from?._serialized || message.from || '',
        to: message.to?._serialized || message.to || '',
        fromMe: Boolean(message.fromMe),
        author: message.author?._serialized || message.author || '',
        pushname: message.pushname || '',
        notifyName: message.notifyName || '',
        hasMedia: Boolean(message.hasMedia),
        isFromMe: message.id?.fromMe || false,
        isMedia: isMedia,
        hasReaction: message.hasReaction ? true : false,
        isForwarded: message.forwarded ? true : false,
        album: [], // Initialize album array for error case
        list: message.list,
        listResponse: message.listResponse,
        eventDescription: message.eventDescription,
        eventEndTime: message.eventEndTime,
        eventExtraGuestsAllowed: message.eventExtraGuestsAllowed,
        eventInvalidated: message.eventInvalidated,
        eventIsScheduledCall: message.eventIsScheduledCall,
        eventJoinLink: message.eventJoinLink,
        eventLocation: message.eventLocation,
        eventName: message.eventName,
        eventStartTime: message.eventStartTime,
        ...getCallLogMessageFields(message),
      };
    }
  }

  public async convertContact(contact: any, chat?: any, fetchProfilePicture: boolean = true): Promise<WAContact> {
    const serverType = contact.id.server || 'c.us';
    const cid = this.safeValue(contact.id._serialized) || (this.safeValue(contact.id.user) + '@' + serverType);
    //debugLogger.log('WPP Bridge: Converting contact:', cid);
    let isUser = contact?.isUser() || false;
    const cus = cid.includes('c.us');
    isUser = isUser || cus;
    let profilePicThumb = '';
    let notSpam = true;
    let preview = null;
    let hasChat = false;
    if (chat) {
      if (chat.notSpam === false) {
        notSpam = false;
      }
      if (chat.previewMessage) {
        preview = {
          id: chat.previewMessage.id?._serialized,
          t: chat.previewMessage.t,
          body: chat.previewMessage.body || '',
          type: chat.previewMessage.type
        };
      }
      hasChat = true;
    }
    // Only fetch profile picture if requested (skip for getAllContacts performance)
    if (fetchProfilePicture && notSpam) {
      try {
        profilePicThumb = await window?.WPP?.contact?.getProfilePictureUrl(cid) || '';
      } catch (e) {
        debugLogger.warn('WPP Bridge: Error getting profile picture:', e);
      }
    }
    let status = '';
    // try {
    //   if(cus) {
    //     status = (await window?.WPP?.contact?.getStatus(cid))?.trim() || '';
    //   }
    // } catch (e) {
    //   // debugLogger.warn('WPP Bridge: Error getting status:', e, cid);
    // }
    const phone = contact.phoneNumber?.user || contact.id.user;

    let isMyContact = false;
    try {
      isMyContact = Boolean(contact?.isMyContact) || false;
    } catch (e) {
      debugLogger.warn('WPP Bridge: Error getting isMyContact:', e);
    }

    let contactData = {
      id: cid,
      name: this.safeValue(contact.name),
      displayName: '',
      phone: phone,
      formattedPhone: this.safeValue(contact.formattedPhone),
      server: serverType,
      serverName: getReadableServerName(serverType),
      profilePicThumb: profilePicThumb,
      pushname: this.safeValue(contact.pushname),
      notifyName: this.safeValue(contact.notifyName),
      // notifyName: '',
      shortName: this.safeValue(contact.shortName),
      formattedName: this.safeValue(contact?.formattedName) || this.safeValue(contact.name),
      status: status,
      verifiedLevel: typeof contact?.verifiedLevel === 'number' ? contact?.verifiedLevel : 0,
      verifiedName: this.safeValue(contact?.verifiedName),
      labels: this.safeValue(contact?.labels, []),
      isMyContact: isMyContact,
      // isMyContact: false,
      isWaContact: Boolean(contact?.isWAContact),
      isMe: Boolean(contact?.isMe),
      // isMe: userId === cid,
      isUser: isUser,
      isGroup: contact?.isGroup(),
      isBusiness: Boolean(contact?.isBusiness),
      isEnterprise: Boolean(contact?.isEnterprise),
      isContactBlocked: this.isBlocked(contact),
      businessProfile: this.safeValue(contact?.businessProfile?._serialized),
      lastSeen: this.safeValue(contact?.lastSeen),
      isManual: false,
      pin: chat?.pin ? true : false,
      spam: notSpam ? false : true,
      preview: preview,
      hasChat: hasChat,
    } as WAContact;

    contactData.displayName = this.getDisplayNameFromContact(contactData);
    if (cid === '65039226687688@lid') {
      debugLogger.warn('[contach info check]', contactData);
    }
    return contactData;
  }

  private getDisplayNameFromContact(contact: WAContact, defaultName: string = 'unknown'): string {
    if (!contact) return defaultName;
    // const formattedName = contact?.formattedName;
    // if(formattedName && formattedName.length > 0 && formattedName.substring(0, 1) !== '+') return formattedName;
    const verifiedName = contact?.verifiedName;
    if (verifiedName && verifiedName.length > 0) return verifiedName;
    const name = contact?.name;
    if (name && name.length > 0) return name;
    const pushname = contact?.pushname;
    if (pushname && pushname.length > 0) return pushname;
    const shortName = contact?.shortName;
    if (shortName && shortName.length > 0) return shortName;
    const notifyName = contact?.notifyName;
    if (notifyName && notifyName.length > 0) return notifyName;
    const phone = contact?.phone;
    return phone || defaultName;
  }

  // Return only the identifier through the isolated-world bridge.
  public async getActiveChatId(): Promise<string | null> {
    const chat = await window.WPP?.chat?.getActiveChat?.();
    return chat?.id?._serialized || null;
  }

  /** Its title in the chat list, if this chat is open. */
  public async getOpenChatName(chatId: string): Promise<string> {
    const chat = await window.WPP?.chat?.getActiveChat?.();
    return chat?.id?._serialized === chatId ? chat.formattedTitle || '' : '';
  }

  /** Who gets a message in this chat: its title, and the phone number if WhatsApp knows it. */
  public async getRecipient(chatId: string): Promise<{ name: string; phone: string }> {
    const chat = await window.WPP?.chat?.get?.(chatId);
    const contact = await Promise.resolve(window.WPP?.contact?.get(chatId)).catch(() => undefined);
    const numberId = [chatId, linkedIds([contact ?? { id: chatId }]).get(chatId)].find(id => id?.endsWith('@c.us'));
    return { name: chat?.formattedTitle || '', phone: numberId ? `+${numberId.split('@')[0]}` : '' };
  }

  /** Whether WhatsApp links these two IDs with one person. */
  public async isSamePerson(id: string, otherId: string): Promise<boolean> {
    const contacts = await Promise.all([id, otherId].map(async one =>
      await Promise.resolve(window.WPP?.contact?.get(one)).catch(() => undefined) ?? { id: one }));
    return linkedIds(contacts).get(id) === otherId;
  }

  public initializeEventListeners(): void {
    if (!this.isWAReady || this.eventsInitialized) return;

    try {
      debugLogger.log('Initializing WPP event listeners...');

      // Listen for active chat changes
      window.WPP?.ev.on('chat.active_chat', async (chat: any) => {
        debugLogger.log('Active chat changed:', chat);
        if (chat) {
          // First of all: the contact below can take a moment, and the page must not show the customer before.
          postMessageToWindow({
            type: 'ACTIVE_CHAT_CHANGED',
            payload: { chatId: chat.id._serialized, name: chat.formattedTitle || '' },
          });
          //this.setToIframe(chat); 
          //GET_CONTACT_DATA_REQUEST
          // window.postMessage({
          //   type: 'GET_CONTACT_DATA_REQUEST',
          //   payload: {contactId: chat.id._serialized}
          // }, '*');
          debugLogger.log('Active chat id:', chat.id._serialized);
          const contact = await this.getContact(chat.id._serialized, chat);
          debugLogger.log('Active chat contact:', contact);
          postMessageToWindow({
            type: 'GET_CONTACT_DATA_REQUEST',
            payload: {
              contactId: chat.id._serialized,
              contact: contact
            }
          });
        } else {
          postMessageToWindow({
            type: 'GOTO_EMPTY_CHAT',
          });
        }
      });
      this.isReadyFor(0); // starts the clock
      window.WPP?.ev.on('blocklist.sync', () => { this.blocklistLoaded = true; });
      //chat.new_message
      window.WPP?.ev.on('chat.new_message', async (message: any) => {
        debugLogger.log('New message in chat:', message);

        // Validate message exists before processing
        if (!message) {
          debugLogger.warn('New message event: message is null or undefined');
          return;
        }

        const cleanedMessage = await this.getCleanedMessage(message);
        debugLogger.log('New message in chat parsed:', cleanedMessage);

        // Cache the shortId→fullId mapping for ChatMessageObserverUI
        if (cleanedMessage.id) {
          const { MessageIdMappingService } = await import('./MessageIdMappingService');
          MessageIdMappingService.getInstance().addMapping(cleanedMessage.id);
        }

        postMessageToWindow({
          type: 'NEW_MESSAGE_EVENT',
          payload: { message: cleanedMessage, blocked: await this.isBlockedPerson(message.chat?.contact ?? { id: cleanedMessage.chatId }) }
        });
      });

      //chat.msg_ack_change
      window.WPP?.ev.on('chat.msg_ack_change', async (data: any) => {
        debugLogger.log('Message acknowledgement changed:', data);
        const cleanedIds = data.ids.map((id: any) => {
          return id._serialized || id;
        });
        if (data.chat.server == 'lid') {
          const ocontact = await window.WPP?.contact.get(data.chat._serialized);
          debugLogger.log('Message acknowledgement changed contact:', ocontact);
          if (ocontact?.phoneNumber) {
            data.chat = ocontact.phoneNumber;
          }
        }
        postMessageToWindow({
          type: 'MSG_ACK_CHANGE_EVENT',
          payload: { ack: data.ack, chat: data.chat, ids: cleanedIds, sender: data.sender }
        });
      });

      // Incoming call event listener
      window.WPP?.ev.on('call.incoming_call', (call: any) => {
        debugLogger.log('Incoming call detected:', call);

        // Start playing ringtone (3 loops)
        //RingService.getInstance().startRing();

        // Send event to content script
        postMessageToWindow({
          type: 'INCOMING_CALL_EVENT',
          payload: {
            id: call.id,
            sender: call.sender,
            isVideo: call.isVideo,
            offerTime: call.offerTime,
            isGroup: call.isGroup,
            peerJid: call.peerJid
          }
        });
      });

      window.WPP?.ev.on('call.state_changed', (call: any) => {
        debugLogger.log('[call log] Call state change detected:', call);

        // Start playing ringtone (3 loops)
        //RingService.getInstance().startRing();

        // Send event to content script
        postMessageToWindow({
          type: 'CALL_STATE_CHANGE_EVENT',
          payload: {
            id: call.id,
            stats: call.state,
            sender: call.sender,
            isVideo: call.isVideo,
            offerTime: call.offerTime,
            isGroup: call.isGroup,
            peerJid: call.peerJid
          }
        });
      });

      window.WPP?.ev.on('chat.presence_change', (data: any) => {
        debugLogger.log('Presence change detected:', data);

        // Send event to content script
        postMessageToWindow({
          type: 'PRESENCE_CHANGE_EVENT',
          payload: data
        });
      });

      whatsappLists.watchLists();

      window.WPP?.ev.on('chat.msg_revoke', (data: any) => {
        debugLogger.log('Message revoked:', data);

        // Send event to content script
        postMessageToWindow({
          type: 'MSG_REVOKE_EVENT',
          payload: data
        });
      });

      this.eventsInitialized = true;
      debugLogger.log('WPP event listeners initialized successfully');
    } catch (error) {
      debugLogger.error('Error initializing WPP event listeners:', error);
    }
  }
}
