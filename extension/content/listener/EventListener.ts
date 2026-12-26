import { ChatMessage, PostMessage, WAContact } from '../../src/types/whatsapp';
import { debugLogger } from '../utils/debug';
import { ActiveChatService } from '../services/ActiveChatService';
import { contentI18n, t } from '../services/i18nService';
import { toast } from '../utils/toastUtils';
import { MainUI } from '../services/ui/MainUI';
import { SmartReplyButtonsUI } from '../services/ui/SmartReplyButtonsUI';
import { ChatStripUI } from '../services/ui/ChatStripUI';
import { PluginManager } from '../services/smartReply/managers/PluginManager';
import { ChatCompanionUI } from '../services/chatCompanion/ChatCompanionUI';
import { sendMessageByMock } from '../utils/utils';
import { AutoReplyService } from '../services/AutoReplyService';
import { MessageService } from '../services/message/MessageService';
import { TranslateService } from '../services/TranslateService';
import { WAProService } from '../services/WAProService';
import { PermissionService } from '../services/PermissionService';
import { ChatMessageObserverUI } from '../services/chatMessage/ChatMessageObserverUI';
import { MessageForwardingService } from '../services/messageForwarding/MessageForwardingService';
import { followUpEvent } from '../services/smartFollowUp/bridge';
import { isPanelCovered, setPanelCovered } from '../services/panelCover';
import { NO_ANSWER } from '../../src/utils/noAnswer';

/** What the panel gets for a request that failed. */
const errorAnswer = (error: unknown) => ({
  error: error instanceof Error ? error.message : 'Unknown error',
  ...((error as { code?: string } | null)?.code === NO_ANSWER ? { code: NO_ANSWER } : {}),
});

export class EventListener {

  constructor(
    private mainUI: MainUI,
    private WAPro: WAProService,
    private currentUser: any
  ) {
    this.WAPro = WAPro;
    this.currentUser = currentUser;
    AutoReplyService.getInstance().setWAPro(WAPro);
    ChatCompanionUI.getInstance().setWAPro(WAPro);
    AutoReplyService.getInstance().setMainUI(this.mainUI);
    MessageForwardingService.getInstance().initialize(WAPro, currentUser);
  }

  private startupRequest?: string;
  private chatChanged = false;
  private lastChat = '';
  private recoveryStarted = false;

  // A chat can already be open before the page's active_chat listener starts.
  // Recover it once when the full panel is ready, never on permission refreshes.
  private async recoverOpenChat(): Promise<void> {
    if (this.chatChanged || this.recoveryStarted || isPanelCovered() || !this.WAPro) return;
    this.recoveryStarted = true;
    try {
      const contactId = await this.WAPro.getActiveChatId();
      if (!contactId || this.chatChanged) return;
      this.startupRequest = this.mainUI.sendToIframe({
        type: 'GET_CONTACT_DATA_REQUEST',
        payload: { contactId, startup: true },
      }).requestId;
    } catch {
      debugLogger.warn('Unable to recover the initial chat');
    }
  }

  public init() {
    if ((window as any).__waPlusEventListenerInitialized) {
      debugLogger.warn('EventListener already initialized, skipping duplicate registration');
      return;
    }
    (window as any).__waPlusEventListenerInitialized = true;
    debugLogger.log('EventListener initialized');

    window.addEventListener('message', async (event: MessageEvent) => {
      if (event.data?.type === 'SMART_FOLLOW_UP') {
        followUpEvent(event, this.mainUI.iframe);
        return;
      }
      if (event.data?.channel === 'WA_PRO_DESKTOP_BRIDGE' && event.data?.message?.type === 'SMART_FOLLOW_UP_RESULT') return;
      // if('react-devtools-content-script' == event?.data?.source) return;
      debugLogger.log('Content script received message event:', event.data?.type);
      const message = event.data as PostMessage;
      switch (message.type) {
        case 'CLOSE_DRAWER':
          this.mainUI.closeDrawer();
          break;
        case 'MESSAGE_ACTION_ROLE_DENIED':
          toast.warning(contentI18n.t('messageRoleDenied'));
          break;
        case 'OPEN_WAPRO_DRAWER':
          this.mainUI.openDrawer();
          break;
        case 'RESIZE_DRAWER':
          this.mainUI.setDrawerWidth(message.payload.width);
          break;
        case 'WA_REQUEST':
          this.handleWARequest(message);
          break;
        case 'ACTIVE_CHAT_CHANGED':
          if (message.payload.chatId !== this.lastChat) this.mainUI.sendToIframe({ type: 'LISTS_FOCUS' });
          this.lastChat = message.payload.chatId;
          this.chatChanged = true;
          ChatStripUI.getInstance().leave(message.payload.chatId);
          ActiveChatService.getInstance().leave(message.payload.chatId);
          ChatCompanionUI.getInstance().show(message.payload.chatId, message.payload.name);
          break;
        case 'COMPANION_DATA':
          ChatCompanionUI.getInstance().receive(message);
          break;
        case 'COMPANION_SAVED':
          ChatCompanionUI.getInstance().saved(message);
          break;
        case 'GET_CONTACT_DATA_REQUEST':
          this.chatChanged = true;
          let timeout = 0;
          if (!this.mainUI.getAppReady()) {
            timeout = 1500;
          }
          setTimeout(() => {
            this.mainUI.sendToIframe(message);
          }, timeout);
          break;
        case 'CONTACT_DATA_RESPONSE':
          const { chatId, contactData, contactInfo } = message.payload;
          if (message.requestId && message.requestId === this.startupRequest) {
            this.startupRequest = undefined;
            const activeId = await this.WAPro.getActiveChatId().catch(() => null);
            if (this.chatChanged || activeId !== chatId) break;
            const companion = ChatCompanionUI.getInstance();
            companion.show(chatId);
            void this.WAPro.getOpenChatName(chatId).then(name => companion.setName(chatId, name), () => undefined);
          }
          const activeChatService = ActiveChatService.getInstance();
          activeChatService.setWAPro(this.WAPro, this.currentUser);
          activeChatService.handleActiveChatChange(chatId, contactData, contactInfo);
          break;
        case 'GET_LANGUAGE_SETTING_REQUEST':
          this.mainUI.sendToIframe(message);
          break;
        case 'APP_READY':
          this.mainUI.setAppReady(true);
          if (typeof message.payload.covered === 'boolean') this.setPanelCovered(message.payload.covered, message.payload.reason);
          if (message.payload.permissions) {
            await PermissionService.getInstance().save(message.payload.permissions);
            this.mainUI.setPermissions(PermissionService.getInstance().getPermissions());
          }
          if (message.payload.language) {
            contentI18n.setLanguage(message.payload.language);
          }

          this.mainUI.updateLanguageUI();
          // A panel sends its settings along when it has started, and when it goes on after it was covered.
          if (message.payload.btnConfig) ChatCompanionUI.getInstance().onPanelStarted();
          ChatCompanionUI.getInstance().onPanelReady();
          if (message.payload.pendingCount !== undefined) {
            this.mainUI.updateTodoBadge(message.payload.pendingCount, message.payload?.overdueCount || 0);
          }

          // Refresh UI texts to reflect new language
          this.updateAutoReplyState(message);

          if (message.payload.btnConfig !== undefined) {
            SmartReplyButtonsUI.getInstance().updateButtons(message.payload.btnConfig);
            void this.recoverOpenChat();
          }
          break;
        case 'LANGUAGE_SETTING_RESPONSE':
          this.mainUI.setAppReady(true);
          if (message.payload.language) {
            const oldLanguage = contentI18n.getCurrentLanguage();
            contentI18n.setLanguage(message.payload.language);

            // Only update UI if language actually changed
            if (oldLanguage !== message.payload.language) {
              debugLogger.log('[EventListener] Language changed from', oldLanguage, 'to', message.payload.language, '- updating UI');

              // Update all UI components with new language
              this.mainUI.updateLanguageUI();
              SmartReplyButtonsUI.getInstance().updateLanguageUI();
              ChatCompanionUI.getInstance().updateLanguageUI();
              ChatStripUI.getInstance().updateLanguageUI();
              // Note: ChatMessageObserverUI doesn't have persistent UI elements,
              // so it doesn't need language update
            }
          }
          break;
        // Listen for messages from iframe
        case 'AUTO_REPLY_STATE_CHANGED':
          this.updateAutoReplyState(message);
          break;
        case 'TIME_BASED_REPLIES_UPDATED':
          // Save updated knowledge to AutoReplyService
          this.updateAutoReplyState(message);
          break;
        case 'KNOWLEDGE_ENTRIES_REQUEST':
          debugLogger.log('retrieving KNOWLEDGE from iframe');
          setTimeout(() => {
            this.mainUI.sendToIframe(message);
          }, 300);
          break;
        case 'NEW_MESSAGE_EVENT':
          const arrivedAt = Date.now();
          ChatCompanionUI.getInstance().onNewMessage();
          await MessageForwardingService.getInstance().handleNewMessage(message.payload?.message || {});
          await MessageService.getInstance().setWAPro(this.WAPro).handleNewMessage(message, arrivedAt);
          break;
        case 'ADD_TODO_REQUEST':
          this.mainUI.sendToIframe(message);
          break;
        case 'UPDATE_CONTACT_LANGUAGE':
          this.mainUI.sendToIframe(message);
          break;
        case 'UPDATE_CONTACT_BIRTHDAY':
          this.mainUI.sendToIframe(message);
          break;
        case 'UPDATE_CONTACT_AI_ASSISTANT':
          this.mainUI.sendToIframe(message);
          break;
        case 'OPEN_CONTACT_SETTINGS':
          this.mainUI.openDrawer('contacts');
          this.mainUI.sendToIframe(message);
          break;
        case 'OPEN_AI_ANALYSIS':
          this.mainUI.openDrawer('ai-analysis');
          this.mainUI.sendToIframe(message);
          break;
        case 'OPEN_SETTINGS':
          this.mainUI.openDrawer('settings');
          this.mainUI.sendToIframe(message);
          break;
        case 'OPEN_TODO_LIST_WITH_CREATE':
          this.mainUI.openDrawer('todolist');
          this.mainUI.sendToIframe(message);
          break;
        case 'TODO_BADGE_UPDATE':
          this.mainUI.updateTodoBadge(message.payload.pendingCount, message.payload?.overdueCount || 0);
          break;
        case 'GOTO_EMPTY_CHAT':
          this.lastChat = '';
          this.chatChanged = true;
          ChatStripUI.getInstance().unmount();
          ActiveChatService.getInstance().leave('');
          ChatCompanionUI.getInstance().hide();
          break;
        case 'FUNCTION_CLICKED':
          this.mainUI.sendToIframe(message);
          break;
        case 'MSG_REVOKE_EVENT':
          this.mainUI.sendToIframe(message);
          break;
        case 'MSG_ACK_CHANGE_EVENT':
          this.mainUI.sendToIframe(message);
          break;
        case 'UPDATE_LABEL_EVENT':
          this.mainUI.sendToIframe(message.payload?.number === this.currentUser?.id ? message : { type: 'LISTS_CHANGED' });
          break;
        case 'LISTS_CHANGED':
        case 'LISTS_FOCUS':
          this.mainUI.sendToIframe(message);
          break;
        case 'CHAT_BUTTONS_CONFIG_UPDATED':
          if (message.payload.btnConfig !== undefined) {
            SmartReplyButtonsUI.getInstance().updateButtons(message.payload.btnConfig);
            void this.recoverOpenChat();
          }
          break;
        case 'PRESENCE_CHANGE_EVENT':
          this.mainUI.sendToIframe(message);
          break;
        case 'PLUGINS_REQUEST':
          this.mainUI.sendToIframe(message);
          break;
        case 'CALL_STATE_CHANGE_EVENT':
          // Delay 10 seconds to ensure call logs are fully updated
          setTimeout(async () => {
            try {
              this.mainUI.sendToIframe({
                type: 'SYNC_CALL_LOGS_FROM_DEVICE',
                payload: {
                  count: 50,
                  reason: 'call-state-change',
                },
              });
            } catch (error) {
              debugLogger.warn('Failed to request call log cloud sync after call state change', error);
            }

            await MessageService.getInstance().setWAPro(this.WAPro).handleCallStateChange(message);
          }, 10000);
          break;
        case 'WORKFLOW_CONFIRMATION_REQUEST':
          await this.handleWorkflowConfirmationRequest(message);
          break;
      }
    });
  }

  private async handleWorkflowConfirmationRequest(message: PostMessage): Promise<void> {
    try {
      const result = await ChatMessageObserverUI.getInstance().showWorkflowConfirmation(message.payload || {});
      this.mainUI.sendToIframe({
        type: 'WA_RESPONSE',
        requestId: message.requestId,
        payload: result || { confirmed: false, message: t('workflowCancelled') },
      });
    } catch (error) {
      debugLogger.error('Workflow confirmation request failed:', error);
      this.mainUI.sendToIframe({
        type: 'WA_RESPONSE',
        requestId: message.requestId,
        payload: {
          confirmed: false,
          error: error instanceof Error ? error.message : 'Workflow confirmation failed',
        },
      });
    }
  }

  // Before anything else is awaited: what the page is writing for a person ends here.
  private setPanelCovered(covered: boolean, reason?: string): void {
    if (covered === isPanelCovered()) return;
    setPanelCovered(covered);
    if (covered) {
      AutoReplyService.getInstance().clearAllContexts();
      PluginManager.getInstance().clearAllPlugins();
      ChatStripUI.getInstance().unmount();
      ChatCompanionUI.getInstance().onPanelCovered(reason);
    } else {
      // The open chat gets its tools back.
      this.chatChanged = false;
      this.recoveryStarted = false;
    }
  }

  private updateAutoReplyState(message: PostMessage) {
    if (isPanelCovered() && message.type !== 'APP_READY') return;
    if (message.payload.autoReplyEnabled !== undefined) {
      this.mainUI.updateAutoReplyFromIframe(message.payload.autoReplyEnabled);
      AutoReplyService.getInstance().setEnabled(message.payload.autoReplyEnabled);
      debugLogger.log('AutoReplyService enabled:', message.payload.autoReplyEnabled, AutoReplyService.getInstance().isEnabled());
    }

    // Save knowledge to AutoReplyService
    if (
      message.payload.knowledgeEntries !== undefined
      || message.payload.autoReplyMessage !== undefined
      || message.payload.timeBasedReplies !== undefined
      || message.payload.callAutoReplySettings !== undefined
    ) {
      AutoReplyService.getInstance().saveKnowledge({
        autoReplyMessage: message.payload.autoReplyMessage,
        knowledgeEntries: message.payload.knowledgeEntries,
        timeBasedReplies: message.payload.timeBasedReplies,
        callAutoReplySettings: message.payload.callAutoReplySettings,
      });
    }
  }

  /**
   * Handle new message event with optimized auto-reply logic
   */
  private async handleWARequest(data: any): Promise<void> {
    const { payload, requestId } = data;

    if (!payload.apiType) {
      debugLogger.error('WA_REQUEST missing apiType');
      return;
    }

    if (!requestId) {
      debugLogger.error('WA_REQUEST missing requestId');
      return;
    }

    try {
      debugLogger.log('Sending WA request:', payload);
      let response = await this.sendWARequest(payload.apiType, payload);

      // Send response back to panel
      this.mainUI.sendToIframe({
        type: 'WA_RESPONSE',
        requestId,
        payload: response
      });
    } catch (error) {
      debugLogger.error('WA request error:', error);
      // Send error back to panel
      this.mainUI.sendToIframe({
        type: 'WA_RESPONSE',
        requestId,
        payload: errorAnswer(error)
      });
    }
  }

  // Send request to WhatsApp inject script
  private async sendWARequest(apiType: string, payload: any = {}): Promise<any> {
    debugLogger.log('WA inject script received request:', { apiType, payload });

    try {
      let response = null;
      const parseQuoteMsg = payload?.parseQuoteMsg ?? true;
      const download = payload?.download ?? true;

      switch (apiType) {
        case 'CHECK_READY':
          response = { ready: this.WAPro.isReady(), user: this.currentUser };
          break;

        case 'GET_CURRENT_USER':
          response = await this.WAPro.getCurrentUser();
          break;

        case 'GET_CONTACT':
          response = await this.WAPro.getContact(payload.contactId);
          break;

        case 'GET_WAITING_CHATS':
          response = await this.WAPro.getWaitingChats(payload?.limit);
          break;

        case 'GET_ALL_CONTACTS':
          response = await this.WAPro.getAllContacts();
          break;

        case 'GET_BLOCKED_CONTACTS':
          response = await this.WAPro.getBlockedContacts();
          break;

        case 'GET_PROFILE_PICTURE':
          response = await this.WAPro.getContactProfilePicture(payload.contactId);
          break;

        case 'SEND_MESSAGE':
          // response = await this.WAPro.sendMessage(payload.contactId, payload.message);
          response = await sendMessageByMock(this.WAPro, payload);
          break;

        case 'SEND_FILE_MESSAGE':
          response = await this.WAPro.sendFileMessage(payload.contactId, payload.file, payload.caption);
          break;

        case 'SEND_LIST_MESSAGE':
          response = await this.WAPro.sendListMessage(payload.contactId, payload.listConfig);
          break;

        case 'SEND_EVENT_MESSAGE':
          response = await this.WAPro.sendEventMessage(payload.contactId, payload.options);
          break;

        case 'OPEN_CHAT':
          response = await this.WAPro.openChat(payload.chatId || payload.contactId, payload.messageId);
          this.mainUI.closeDrawer();
          break;

        case 'PIN_CHAT':
          response = await this.WAPro.pinChat(payload.chatId, payload.isPin);
          break;

        case 'GET_LIST_NAME':
          response = await this.WAPro.getListName(payload.listId, payload.expectedNumber);
          break;

        case 'GET_LISTS':
          response = await this.WAPro.getLists(payload.expectedNumber, payload.revision);
          break;

        case 'CHANGE_LIST':
          response = await this.WAPro.changeList(payload.listId, payload.add, payload.remove, payload.expectedNumber);
          break;

        case 'CREATE_LIST':
          response = await this.WAPro.createList(payload.name, payload.color, payload.expectedNumber);
          break;

        case 'RENAME_LIST':
          response = await this.WAPro.renameList(payload.listId, payload.name, payload.expectedNumber);
          break;

        case 'DELETE_LIST':
          response = await this.WAPro.deleteList(payload.listId, payload.expectedNumber, payload.requested);
          break;

        case 'GET_CHAT_MESSAGES':
          response = await TranslateService.getInstance().getFormattedChatContext(payload.chatId, payload.messageId, payload.count, payload.onlyText || false);

          // Process response to enrich missing contact information
          if (response && Array.isArray(response)) {
            // debugLogger.warn('get chat mesage', response)
            response = await this.enrichMessagesWithContactInfo(response);
          }
          break;
        case 'message.getMedia':
          response = await this.WAPro.downloadMediaFromCache(payload.messageId, payload.options || {});
          break;

        // Uploads the file of a media message and returns the message with the link as its body. A file over
        // maxBytes is not fetched: only the ID and the size are returned.
        case 'GET_MESSAGE_WITH_MEDIA': {
          const mediaMessage = await this.WAPro.getMessageById(payload.messageId, false);
          if (mediaMessage && (mediaMessage.filesize ?? 0) > (payload.maxBytes ?? Infinity)) {
            response = { id: mediaMessage.id, filesize: mediaMessage.filesize };
            break;
          }
          response = mediaMessage && await MessageService.getInstance().setWAPro(this.WAPro).parseMessage(mediaMessage, false, true, payload.session);
          break;
        }

        case 'GET_CHAT_MESSAGES_HISTORY':
          const messages = await this.WAPro.getChatMessage(payload.chatId, payload.options, parseQuoteMsg);
          let validMessages: ChatMessage[] = [];
          for (const msg of messages) {
            if (msg.isMedia) {
              const parsedMsg = await MessageService.getInstance().parseMessage(msg, parseQuoteMsg, download);
              validMessages.push(parsedMsg);
            } else {
              validMessages.push(msg);
            }
          }
          response = validMessages;
          break;

        case 'GET_GROUP_PARTICIPANTS':
          response = await this.WAPro.getGroupParticipants(payload.groupId);
          break;
        case 'GET_GROUPS':
          response = await this.WAPro.getGroups(payload.groupId);
          break;
        case 'GET_CALL_LOGS':
          response = await this.WAPro.getCallLogs(payload.count);
          break;
        case 'GET_ALL_CHATS':
          response = await this.WAPro.getAllChat();
          break;
        case 'GET_ALL_CHAT_MESSAGES':
          response = await this.WAPro.getAllChatsHistoryMessages(
            payload.timestamp,
            payload.lastMessageIdMap || payload.lastMesageIdMap || payload.lastChatIdMap,
            payload.excludeMessageIds,
            {
              maxMessagesPerChat: payload.maxMessagesPerChat,
              parseQuoteMsg,
            }
          );
          if (parseQuoteMsg || download) {
            for (const [key, values] of Object.entries(response)) {
              response[key] = await Promise.all(
                values.map(value =>
                  MessageService.getInstance().parseMessage(value, parseQuoteMsg, download)
                )
              );
            }
          }
          break;

        case 'WHATSAPP_CMD': {
          // Dynamic WPP command execution - delegated to WAProService
          // { namespace, function, params }
          // namespace='chat', function='sendTextMessage' → window.WPP.chat.sendTextMessage
          const { namespace, function: functionName, params } = payload;

          if (!namespace || !functionName) {
            throw new Error('WHATSAPP_CMD missing namespace or function');
          }

          debugLogger.log('[WHATSAPP_CMD] Delegating to WAProService:', { namespace, functionName, params });

          // Use WAProService.callWPPMethod() - it has access to window.WPP
          response = await this.WAPro.callWPPMethod(namespace, functionName, params || {});

          debugLogger.log('[WHATSAPP_CMD] Result:', response);
          break;
        }

        default:
          debugLogger.warn('Unknown request type:', apiType);
          response = { error: 'Unknown request type' };
      }

      // Send response back
      debugLogger.log('WA inject script sending response:', { payload, response });

      return response;

    } catch (error) {
      debugLogger.error('WA inject script error:', error);
      return errorAnswer(error);
    }
  }

  /**
   * Enrich messages with contact information if notifyName or pushname is missing
   */
  private async enrichMessagesWithContactInfo(messages: ChatMessage[]): Promise<any[]> {
    if (!messages || !Array.isArray(messages)) {
      return messages;
    }

    // Create a map to store contact info and avoid duplicate API calls
    const contactCache = new Map<string, WAContact>();

    try {
      // First pass: identify messages that need contact info and collect unique contact IDs
      const messagesToEnrich = messages.filter(message => {
        // Get the appropriate contact ID based on message type
        const contactId = message?.isGroupMsg ? message?.participant : message?.from;

        // Check if message has contact information that needs enrichment
        return message &&
          contactId &&
          (!message.notifyName || !message.pushname);
      });

      // debugLogger.warn('Messages needing contact enrichment:', messagesToEnrich);

      if (messagesToEnrich.length === 0) {
        return messages; // No enrichment needed
      }

      // Collect unique contact IDs based on message type
      const uniqueContactIds = [...new Set(messagesToEnrich.map(message => {
        return message?.isGroupMsg ? message?.participant : message?.from;
      }).filter(Boolean))];
      // debugLogger.warn('Unique contact IDs to fetch:', uniqueContactIds);

      // Fetch contact information for unique IDs
      const contactPromises = uniqueContactIds.map(async (contactId) => {
        try {
          if (!contactId) {
            return { contactId: undefined, contact: null };
          }
          // debugLogger.warn('Fetching contact info for:', contactId);
          const contact = await this.WAPro.getContact(contactId);
          if (contact) {
            contactCache.set(contactId, contact);
          }
          return { contactId, contact };
        } catch (error) {
          // debugLogger.warn(`Failed to get contact info for ${contactId}:`, error);
          return { contactId: undefined, contact: null };
        }
      });

      // debugLogger.warn('Fetching contact info for all unique contacts...');
      const contactResults = await Promise.all(contactPromises);
      debugLogger.log('Finished fetching contact info', contactResults.length, 'results');

      // Second pass: enrich messages with cached contact information
      return messages.map(message => {
        // If message already has both notifyName and pushname, return as-is
        if (message && message.notifyName && message.pushname) {
          return message;
        }

        // Get the appropriate contact ID based on message type
        const contactId = message?.isGroupMsg ? message?.participant : message?.from;

        // If message has a contact ID, try to get contact info
        if (message && contactId && contactCache.has(contactId)) {
          const contact = contactCache.get(contactId);

          if (contact) {
            return {
              ...message,
              // Update missing fields with contact information
              notifyName: message.notifyName || contact.notifyName || contact.pushname,
              pushname: message.pushname || contact.pushname || contact.notifyName
            };
          }
        }

        return message;
      });

    } catch (error) {
      debugLogger.error('Error enriching messages with contact info:', error);
      return messages; // Return original messages on error
    }
  }

}
