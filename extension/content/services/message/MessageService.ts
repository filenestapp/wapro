import { ChatMessage, PostMessage, WorkflowContext } from "../../../src/types/whatsapp";
import { debugLogger } from '../../utils/debug';
import { Singleton } from "../../utils/Singleton";
import { findConversationComposeInput } from '../ui/translateButtonPlacement';
import { MainUI } from "../ui/MainUI";
import { AutoReplyService } from "../AutoReplyService";
import { ApiProxyService } from "../ApiProxyService";
import { TranslateService } from "../TranslateService";
import { WAProService } from "../WAProService";
import { SmartReplyButtonsUI } from "../ui/SmartReplyButtonsUI";
import { iframeWorkflowService } from "../iframeWorkflowService";
import { MediaCacheService } from "../mediaCacheService";
import { getCallLogMessageFields, stringifyCallLogMessageBody } from "../../../src/utils/callLogMessage";
import {
  canAutoReplyToIncomingMessage,
  isSameChatId,
  resolveAutoReplyDecision,
} from "./autoReplyDecision.mjs";
import { resolveCallAutoReplyConfig } from "./callAutoReplyDecision.mjs";

type AIAssistantConversationMode = 'send' | 'draft';
type AutoReplyFallbackOption = {
  source: 'timeBased' | 'autoReply';
  message: string;
};

type AutoReplyDecision = {
  shouldUseAIAssistant: boolean;
  reason: string;
  fallback: AutoReplyFallbackOption | null;
};

type DraftFailure = 'aiAssistantCancelled' | 'aiAssistantDraftFailed' | 'aiDraftCancelled' | 'aiDraftNoReply' |
  'aiDraftOccupied' | 'aiDraftNotApplied' | 'aiDraftBusy' | 'accessPromptShown';

interface AIAssistantConversationOptions {
  isDraftCurrent?: () => boolean;
  onDraftFailure?: (reason: DraftFailure) => void;
  mode?: AIAssistantConversationMode;
  contextCount?: number;
  contextMessageId?: string;
  useAnimation?: boolean;
  autoReplyFallback?: AutoReplyFallbackOption | null;
}

// Some composer versions render emoji as images and each line as a
// paragraph. Read a detached copy without modifying the live editor.
function matchesDraft(editor: HTMLElement, reply: string): boolean {
  const normalize = (value: string) => value.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();
  const expected = normalize(reply);
  // innerText inserts its own paragraph spacing and omits image alt text.
  if (!editor.querySelector('p, img') && normalize(editor.innerText ?? editor.textContent ?? '') === expected) return true;
  const copy = editor.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('img[alt]').forEach(image => image.replaceWith(image.getAttribute('alt')!));
  // A final BR holds the caret. Keep earlier breaks and count each paragraph once.
  copy.querySelectorAll('p').forEach(line => {
    if (line.lastChild?.nodeName === 'BR') line.lastChild.remove();
    line.append('\n');
  });
  copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  return normalize(copy.textContent ?? '') === expected;
}

export class MessageService extends Singleton<MessageService> {
  private readonly pendingDrafts = new Set<string>();
  private mainUI: MainUI;
  private WAPro: WAProService | undefined;
  private apiProxyService: ApiProxyService;

  constructor() {
    super();
    this.mainUI = MainUI.getInstance();
    this.apiProxyService = ApiProxyService.getInstance();
  }

  public setWAPro(WAPro: WAProService): MessageService {
    this.WAPro = WAPro;
    return this;
  }
  public async handleNewMessage(message: PostMessage): Promise<void> {
    try {
      debugLogger.log('[handleNewMessage] Processing NEW_MESSAGE_EVENT', message);

      const incomingMessage = await this.parseMessage(message.payload.message as ChatMessage);

      this.mainUI.sendToIframe(message);

      //0@c.us
      // Only process personal messages (not from groups)
      if (!incomingMessage?.from?.endsWith('@c.us') && !incomingMessage?.from?.endsWith('@lid')) {
        debugLogger.log('[handleNewMessage] Message is not from personal user');
        return;
      }

      if (incomingMessage.from === '0@c.us') {
        debugLogger.log('[handleNewMessage] Message is from whatsapp self');
        return;
      }


      const chatId = incomingMessage.chatId || '';
      const messageBody = incomingMessage.body?.trim() || '';
      const autoReplyEnabled = this.mainUI.getAutoReplyEnabled();

      // Handle self-chat commands
      if (chatId && chatId === this.mainUI.currentUser.id) {
        debugLogger.log('[handleNewMessage] Message is from self chat');
        if (messageBody === 'offline') {
          if (!autoReplyEnabled) {
            this.WAPro?.sendMessage(chatId, 'Auto reply is already disabled');
            return;
          }
          this.mainUI.toggleAutoReply();
          this.WAPro?.sendMessage(chatId, 'Auto reply is disabled');
          return;
        }
        if (messageBody === 'online') {
          if (autoReplyEnabled) {
            this.WAPro?.sendMessage(chatId, 'Auto reply is already enabled');
            return;
          }
          this.mainUI.toggleAutoReply();
          this.WAPro?.sendMessage(chatId, 'Auto reply is enabled');
          return;
        }
        if (messageBody === 'status') {
          this.WAPro?.sendMessage(chatId, 'Auto reply is ' + (autoReplyEnabled ? 'enabled' : 'disabled'));
          return;
        }
        return;
      }

      // Don't reply to own messages
      if (incomingMessage.fromMe) {
        debugLogger.log('[handleNewMessage] Message is from me');
        return;
      }
      // Get user language preference from contact data
      // const chatMessageObserverUI = ChatMessageObserverUI.getInstance();
      // const customData = chatMessageObserverUI.getCustomData();
      // const userLanguage = customData?.language || 'en';
      debugLogger.log('[handleNewMessage] Getting contact data for', chatId);
      const responseData = await ApiProxyService.getInstance().sendToIframe({
        type: 'GET_CONTACT_DATA_REQUEST',
        payload: {
          contactId: chatId,
        }
      });
      debugLogger.log('[handleNewMessage] Processing message with AutoReplyService', responseData);
      const contactData = responseData?.payload?.contactData;
      const userLanguage = contactData?.language || 'en';

      // Check if contact has workflow and if it should be executed
      const workflow = contactData?.workflow;
      let workflowExecuted = false;

      if (workflow?.id && workflow?.sentAt && chatId) {
        const currentTime = Date.now();
        const timeDiff = currentTime - workflow.sentAt;
        const thirtyMinutesInMs = 30 * 60 * 1000; // 30 minutes in milliseconds

        debugLogger.log('[handleNewMessage] Workflow check:', {
          workflowId: workflow.id,
          sentAt: new Date(workflow.sentAt),
          currentTime: new Date(currentTime),
          timeDiffMinutes: Math.floor(timeDiff / (60 * 1000))
        });

        if (timeDiff <= thirtyMinutesInMs) {
          debugLogger.log('[handleNewMessage] Executing workflow for contact:', chatId, 'workflowId:', workflow.id);

          workflowExecuted = await this.executeFunction(workflow, incomingMessage, chatId, contactData);

        } else {
          debugLogger.log('[handleNewMessage] Workflow sendAt is too old, falling back to auto-reply');
        }
      }

      // Check if AI Assistant is enabled for this specific contact
      const aiAssistantEnabled = contactData?.aiAssistantEnabled || false;
      debugLogger.log('[handleNewMessage] AI Assistant enabled for this contact:', aiAssistantEnabled);

      const canProcessChat = canAutoReplyToIncomingMessage(
        incomingMessage,
        chatId,
        this.mainUI.currentUser?.id
      );

      let autoReplyFallback: {
        source: 'timeBased' | 'autoReply' | null;
        message: string;
      } = {
        source: null,
        message: '',
      };

      if (autoReplyEnabled) {
        const fallbackKnowledge = await AutoReplyService.getInstance().getAIAssistantFallbackKnowledge(
          chatId,
          userLanguage
        );
        autoReplyFallback = {
          source: fallbackKnowledge.source,
          message: fallbackKnowledge.message,
        };
      }

      const replyDecision = resolveAutoReplyDecision({
        workflowExecuted,
        aiAssistantEnabled,
        globalAutoReplyEnabled: autoReplyEnabled,
        canProcessChat,
        fallbackSource: autoReplyFallback.source,
        fallbackMessage: autoReplyFallback.message,
      }) as AutoReplyDecision;

      debugLogger.log('[handleNewMessage] Auto reply decision:', replyDecision);

      if (replyDecision.shouldUseAIAssistant) {
        debugLogger.log('[handleNewMessage] Processing auto reply with AI Assistant conversation');
        const shouldAnimateAutoReplyToggle = autoReplyEnabled;
        if (shouldAnimateAutoReplyToggle) {
          this.mainUI.beginAutoReplyProcessing();
        }
        try {
          await this.processAIAssistantConversation(
            incomingMessage,
            messageBody,
            chatId,
            contactData,
            {
              autoReplyFallback: replyDecision.fallback,
            }
          );
        } finally {
          if (shouldAnimateAutoReplyToggle) {
            this.mainUI.endAutoReplyProcessing();
          }
        }
      }
    } catch (error) {
      debugLogger.error('[handleNewMessage] Error:', error);
    }
  }

  public async draftAIAssistantReplyForChat(chatId: string, contactData?: any): Promise<string | null> {
    try {
      if (!this.WAPro) {
        debugLogger.error('[AI Assistant] WAPro service not available for draft generation');
        return null;
      }

      const messages = await this.WAPro.getChatMessage(chatId, { count: 10 });
      const recentMessages = Array.isArray(messages) ? messages : [];

      if (recentMessages.length === 0) {
        debugLogger.warn('[AI Assistant] No messages found for draft generation:', chatId);
        return null;
      }

      let incomingMessage: ChatMessage | null = null;
      let messageBody = '';

      for (let i = recentMessages.length - 1; i >= 0; i--) {
        const parsedMessage = recentMessages[i];
        const parsedBody = this.getAIAssistantMessageBody(parsedMessage);
        if (parsedBody) {
          incomingMessage = parsedMessage;
          messageBody = parsedBody;
          break;
        }
      }

      if (!incomingMessage || !messageBody) {
        const latestMessage = recentMessages[recentMessages.length - 1];
        debugLogger.warn('[AI Assistant] Recent messages have no text content for draft generation:', latestMessage.id);
        return null;
      }

      return await this.processAIAssistantConversation(
        incomingMessage,
        messageBody,
        chatId,
        contactData,
        {
          mode: 'draft',
          contextCount: 10,
          contextMessageId: incomingMessage.id,
          useAnimation: false
        }
      );
    } catch (error) {
      debugLogger.error('[AI Assistant] Error generating draft for chat:', error);
      return null;
    }
  }

  // Drafts never enter the automation loop. Even its waiting animation
  // writes to (and subsequently clears) the user's composer.
  private async draftReply(
    message: ChatMessage, text: string, chatId: string, options: AIAssistantConversationOptions
  ): Promise<string | null> {
    const fail = (reason: DraftFailure): null => {
      options.onDraftFailure?.(reason);
      return null;
    };
    const wa = this.WAPro;
    const editor = findConversationComposeInput();
    if (!wa || !editor) return fail('aiDraftNotApplied');
    if (!chatId || chatId === 'OFFLINE' || (message.chatId && !isSameChatId(message.chatId, chatId))) {
      return fail('aiDraftCancelled');
    }
    if (!text.trim()) return fail('aiDraftNoReply');
    if (this.pendingDrafts.has(chatId)) return fail('aiDraftBusy');
    this.pendingDrafts.add(chatId);
    const current = () => this.WAPro === wa && options.isDraftCurrent?.() !== false &&
      SmartReplyButtonsUI.getInstance().isCurrentChat(chatId) && editor === findConversationComposeInput();
    const occupied = () => !!editor.textContent || !!editor.querySelector('img, [contenteditable="false"]');
    try {
      if (!current()) return fail('aiDraftCancelled');
      if (occupied()) return fail('aiDraftOccupied');
      const context = await TranslateService.getInstance().setWAPro(wa).getFormattedChatContext(
        chatId, options.contextMessageId || message.id, options.contextCount ?? 10
      );
      if (!isSameChatId(await wa.getActiveChatId(), chatId) || !current()) return fail('aiDraftCancelled');
      if (occupied()) return fail('aiDraftOccupied');
      const { payload } = await this.apiProxyService.sendToIframe({
        type: 'AI_ASSISTANT_ANALYZE',
        payload: {
          mode: 'draft', chatId, messageText: text, round: 1, maxRounds: 1, forceReply: true,
          contextMessages: context.filter(item => !item.chatId || isSameChatId(item.chatId, chatId)),
        },
      });
      if (payload?.accessPromptShown) return fail('accessPromptShown');
      if (payload?.error === 'Request cancelled') return fail('aiAssistantCancelled');
      if (!current()) return fail('aiDraftCancelled');
      if (payload?.success !== true || payload.error || payload.status === 'OFFLINE' ||
          (payload.code != null && payload.code !== 0)) {
        return fail(payload?.error === 'NO_REPLY' ? 'aiDraftNoReply' : 'aiAssistantDraftFailed');
      }
      const reply = this.getAIAssistantReplyText(payload.data);
      if (!reply) return fail('aiDraftNoReply');

      if (!isSameChatId(await wa.getActiveChatId(), chatId) || !current()) return fail('aiDraftCancelled');
      if (occupied()) return fail('aiDraftOccupied');
      const result = await wa.setInputText(reply, chatId);
      if (result === false || result === null || result === 'OFFLINE' || result?.status === 'OFFLINE' ||
          result?.success === false || result?.error || (result?.code != null && result.code !== 0)) {
        return fail('aiDraftNotApplied');
      }
      // The bridge may resolve even when no text was applied. Verify the
      // same visible composer after the host has had a chance to render.
      if (!occupied()) {
        await new Promise<void>(resolve => {
          const finish = () => {
            observer.disconnect();
            clearTimeout(timer);
            resolve();
          };
          const observer = new MutationObserver(() => { if (occupied()) finish(); });
          const timer = setTimeout(finish, 750);
          observer.observe(editor, { subtree: true, characterData: true, childList: true });
        });
      }
      if (!isSameChatId(await wa.getActiveChatId(), chatId) || !current()) return fail('aiDraftCancelled');
      return matchesDraft(editor, reply) ? reply : fail('aiDraftNotApplied');
    } catch (error) {
      return fail(error instanceof Error && (error.name === 'AbortError' || error.message === 'Request cancelled')
        ? 'aiAssistantCancelled' : 'aiAssistantDraftFailed');
    } finally {
      this.pendingDrafts.delete(chatId);
    }
  }

  /**
   * Process multi-round AI Assistant conversation
   * @param incomingMessage The incoming message from user
   * @param messageBody The message text content
   * @param chatId The chat ID
   * @param contactData The contact data including knowledge base
   */
  public async processAIAssistantConversation(
    incomingMessage: ChatMessage,
    messageBody: string,
    chatId: string,
    contactData?: any,
    options: AIAssistantConversationOptions = {}
  ): Promise<string | null> {
    if (options.mode === 'draft') {
      return this.draftReply(incomingMessage, messageBody, chatId, options);
    }
    const contextCount = options.contextCount ?? 10;
    const contextMessageId = options.contextMessageId || incomingMessage.id;
    const useAnimation = options.useAnimation !== false;
    const smartReplyUI = SmartReplyButtonsUI.getInstance();
    const useVisualFeedback = useAnimation && smartReplyUI.isCurrentChat(chatId);
    let generatedReply: string | null = null;

    try {
      const maxRounds = 5;
      let round = 0;
      let shouldContinue = true;
      let lastWorkflowResult: any = null;
      let contextMessages: any[] = [];

      // Get initial 10 messages for context
      contextMessages = await TranslateService.getInstance().getFormattedChatContext(
        chatId,
        contextMessageId,
        contextCount
      );

      debugLogger.log('[AI Assistant] Starting multi-round conversation', {
        chatId,
        messageBody,
        contextMessagesCount: contextMessages?.length || 0
      });

      // Get AI Assistant bot info for better responses
      const botInfo = await smartReplyUI.getAIAssistantBotInfo();
      if (botInfo) {
        debugLogger.log('[AI Assistant] Using bot info for context:', botInfo);
      }

      // Only the visible current chat may control button animation or input state.
      if (useVisualFeedback) {
        smartReplyUI.startAIAssistantAnimation(chatId);
      } else if (useAnimation) {
        debugLogger.log('[AI Assistant] Skipping visual feedback for non-current chat', {
          targetChatId: chatId,
          currentChatId: smartReplyUI.getCurrentChatId(),
        });
      }

      while (shouldContinue && round < maxRounds) {
        round++;
        debugLogger.log(`[AI Assistant] Round ${round}/${maxRounds}`);

        // Check if request was cancelled
        const abortSignal = useVisualFeedback ? smartReplyUI.getAIAssistantAbortSignal() : undefined;
        if (abortSignal?.aborted) {
          debugLogger.log('[AI Assistant] Request was cancelled by user');
          break;
        }

        // Prepare payload for AI analysis
        const aiPayload = {
          chatId,
          messageText: messageBody,
          contextMessages: contextMessages,
          round: round,
          maxRounds: maxRounds,
          lastWorkflowResult: lastWorkflowResult,
          forceReply: round === maxRounds, // Force reply on last round
          autoReplyFallback: options.autoReplyFallback,
          abortSignal: abortSignal ? { aborted: false } : undefined // Signal placeholder for iframe
        };

        // Request AI analysis from iframe
        const response = await this.apiProxyService.sendToIframe({
          type: 'AI_ASSISTANT_ANALYZE',
          payload: aiPayload
        });

        // Check if request was cancelled during processing
        const currentAbortSignal = useVisualFeedback ? smartReplyUI.getAIAssistantAbortSignal() : undefined;
        if (currentAbortSignal?.aborted) {
          debugLogger.log('[AI Assistant] Request was cancelled during processing');
          break;
        }

        if (response?.payload?.success !== true || response.payload.error || response.payload.status === 'OFFLINE' ||
            (response.payload.code != null && response.payload.code !== 0)) {
          // Check if it's a cancellation error
          if (response?.payload?.error === 'Request cancelled') {
            debugLogger.log('[AI Assistant] Request cancelled by user');
            break;
          }
          debugLogger.error('[AI Assistant] AI analysis failed:', response?.payload);
          break;
        }

        const aiResult = response.payload.data;
        debugLogger.log('[AI Assistant] AI result:', aiResult);

        // Check if AI wants to execute workflow or send reply
        if (aiResult?.type === 'workflow' && typeof aiResult.workflowId === 'string' &&
            aiResult.workflowId.trim() && round < maxRounds &&
            Object.keys(aiResult).every(key => ['type', 'workflowId', 'reasoning'].includes(key)) &&
            (!('reasoning' in aiResult) || typeof aiResult.reasoning === 'string')) {
          // Execute workflow
          debugLogger.log('[AI Assistant] Executing workflow:', aiResult.workflowId);

          const workflowResult = await this.executeAIAssistantWorkflow(
            aiResult.workflowId,
            incomingMessage,
            chatId,
            contactData,
            contextMessages
          );

          // Check if workflow execution failed
          if (workflowResult === null || workflowResult === undefined) {
            debugLogger.warn('[AI Assistant] Workflow execution failed, skipping to last round');
            // Skip to last round directly
            round = maxRounds - 1;
            // Set lastWorkflowResult to indicate failure
            lastWorkflowResult = { error: 'Workflow execution failed', success: false };
          } else {
            lastWorkflowResult = workflowResult;
          }

          // Get updated context after workflow execution
          contextMessages = await TranslateService.getInstance().getFormattedChatContext(
            chatId,
            contextMessageId,
            contextCount
          );

          // Continue to next round for AI to analyze workflow result
          shouldContinue = true;

        } else if (aiResult?.type === 'reply') {
          const replyText = this.getAIAssistantReplyText(aiResult);
          if (!replyText) {
            debugLogger.warn('[AI Assistant] Empty reply content:', aiResult.replyContent);
            shouldContinue = false;
            continue;
          }

          generatedReply = replyText;

          // Send reply directly
          debugLogger.log('[AI Assistant] Sending reply:', aiResult.replyContent);

          const isGroupChat = chatId.endsWith('@g.us');

          const replyOptions: any = {};

          if (isGroupChat && incomingMessage.isGroupMsg) {
            replyOptions.mentionedList = [incomingMessage.from];

            if (incomingMessage.id) {
              replyOptions.quotedMsg = incomingMessage.id;
            }

            debugLogger.log('[AI Assistant] Sending group reply with options:', replyOptions);
          }

          this.WAPro?.sendMessage(chatId, replyText, replyOptions);

          // End conversation
          shouldContinue = false;

        } else {
          // Unexpected response, end conversation
          debugLogger.warn('[AI Assistant] Unexpected AI response:', aiResult);
          shouldContinue = false;
        }
      }

      // Check if conversation was cancelled
      const finalAbortSignal = useVisualFeedback ? smartReplyUI.getAIAssistantAbortSignal() : undefined;
      if (finalAbortSignal?.aborted) {
        debugLogger.log('[AI Assistant] Conversation was cancelled by user');
      } else {
        debugLogger.log(`[AI Assistant] Conversation ended after ${round} rounds`);
      }

      return generatedReply;
    } catch (error) {
      debugLogger.error('[AI Assistant] Error processing multi-round conversation:', error);
      return null;
    } finally {
      // Stop AI Assistant animation
      if (useVisualFeedback) {
        smartReplyUI.stopAIAssistantAnimation(true, chatId);
      }
    }
  }

  private getAIAssistantMessageBody(message: ChatMessage, fallbackText: string = ''): string {
    if (!message.isMedia && !message.hasMedia && typeof message.body === 'string' && message.body.trim()) {
      return message.body.trim();
    }
    if (typeof message.caption === 'string' && message.caption.trim()) {
      return message.caption.trim();
    }
    return fallbackText.trim();
  }

  private getAIAssistantReplyText(result: any): string {
    if (result?.type !== 'reply' || typeof result.replyContent !== 'string' ||
        Object.keys(result).some(key => !['type', 'replyContent', 'reasoning'].includes(key)) ||
        ('reasoning' in result && typeof result.reasoning !== 'string')) return '';
    const text = result.replyContent.trim();
    return /^(?:OFFLINE$|[{\[]|```)/i.test(text) ? '' : text;
  }

  /**
   * Execute workflow for AI Assistant
   */
  private async executeAIAssistantWorkflow(
    workflowId: string,
    incomingMessage: ChatMessage,
    chatId: string,
    contactData: any,
    contextMessages: any[]
  ): Promise<any> {
    try {
      const workflowContext: WorkflowContext = {
        incomingMessage,
        chatId,
        contextMessages,
        aiAgent: 1,
      };

      const result = await iframeWorkflowService.executeWorkflowViaIframe(workflowId, workflowContext);

      debugLogger.log('[AI Assistant] Workflow execution result', result);
      return result.code === 0 ? result.data : null;
    } catch (error) {
      debugLogger.error('[AI Assistant] Error executing workflow:', error);
      return null;
    }
  }

  private async executeFunction(func: any, incomingMessage: ChatMessage, chatId: string, contactData: any) {
    try {
      incomingMessage = await this.hydrateQuotedMessage(incomingMessage);

      // Get context messages if needed
      let contextMessages: any[] | undefined = undefined;
      if (func.contextCount > 0) {
        contextMessages = await TranslateService.getInstance().getFormattedChatContext(
          chatId,
          incomingMessage.id,
          func.contextCount
        );
      }

      // Execute workflow via iframe workflow service
      const workflowContext: WorkflowContext = {
        incomingMessage,
        chatId,
        contextMessages
      };

      const result = await iframeWorkflowService.executeWorkflowViaIframe(func.id, workflowContext);

      debugLogger.log('MessageService: Workflow execution result', result);

      if (result.code === 0 && result.data) {
        debugLogger.log('Workflow executed successfully:', result.data);
        if (result.data.type === 'sendMessage' && result.data.message) {
          if (result.data.to && typeof result.data.to === 'object') {
            result.data.to.forEach((to: string) => {
              this.WAPro?.sendMessage(to, result.data.message);
            });
          } else {
            this.WAPro?.sendMessage(chatId, result.data.message);
          }
        }
        return true;
      } else {
        debugLogger.error('Workflow execution failed:', result);
        return false;
      }
    } catch (error) {
      debugLogger.error('Error executing workflow:', error);
      return false;
    }
  }

  private async hydrateQuotedMessage(message: ChatMessage): Promise<ChatMessage> {
    if (!message?.quotedMsgId || message.quotedMsg || !this.WAPro) {
      return message;
    }

    const quotedMsg = await this.WAPro.getMessageById(message.quotedMsgId, false);
    if (!quotedMsg) {
      debugLogger.warn('[MessageService] quoted message not found before workflow execution', {
        messageId: message.id,
        quotedMsgId: message.quotedMsgId,
      });
      return message;
    }

    return { ...message, quotedMsg };
  }

  /**
   * Parse WhatsApp message and upload media if present
   * @see https://wppconnect.io/wa-js/classes/whatsapp.MsgModel.html
   */
  public async parseMessage(message: ChatMessage, parseQuoteMsg: boolean = true, download: boolean = true): Promise<ChatMessage> {
    if (parseQuoteMsg && message.quotedMsg && message.quotedMsg.mediaKey) {
      message.quotedMsg = await this.parseMessage(message.quotedMsg, parseQuoteMsg, download);
    }

    if (download && message.isMedia) {
      let messageBody = '';
      // debugLogger.log('WPP Bridge: Downloading media:', message.id, message.mediaKey, message);
      try {
        // Use MediaCacheService for cached media download
        const mediaResult = await MediaCacheService.getInstance().setWAProService(this.WAPro!).downloadMedia(message, {
          blob: true,
          imageCompress: false,
          caption: false
        });
        const mediaBody = mediaResult.url;

        debugLogger.log('WPP Bridge: Media downloaded (from cache:', mediaResult.fromCache, ')');
        if (mediaBody) {
          // const mediaUrl = await ApiProxyService.getInstance().updateToR2({
          //   messageId: message.serialized,
          //   type: message.type,
          //   mimetype: message.mimetype,
          //   chatId: message.chatId,
          //   caption: message.caption
          // } as uploadMetadata, mediaBody);
          messageBody = mediaBody;
        } else {
          messageBody = message.caption || '';
        }
      } catch (error) {
        debugLogger.error('Error downloading media:', error);
        //messageBody = message.caption || '';
      }
      message.body = messageBody;
    }

    if (message.type === 'list' && message.list) {
      message.body = JSON.stringify(message.list);
    }

    if (message.type === 'call_log') {
      Object.assign(message, getCallLogMessageFields(message));
      message.body = stringifyCallLogMessageBody(message);
    }

    if (message.type.startsWith('event')) {
      message.body = JSON.stringify({
        eventDescription: message.eventDescription,
        eventEndTime: message.eventEndTime,
        eventExtraGuestsAllowed: message.eventExtraGuestsAllowed,
        eventInvalidated: message.eventInvalidated,
        eventIsScheduledCall: message.eventIsScheduledCall,
        eventJoinLink: message.eventJoinLink,
        eventLocation: message.eventLocation,
        eventName: message.eventName,
        eventStartTime: message.eventStartTime
      });
    }

    return message;
  }

  /**
   * Process missed/rejected call with AI Assistant
   * Optimized prompt for call log scenarios
   */
  public async processCallWithAIAssistant(
    callMessage: ChatMessage,
    callInfo: any,
    chatId: string
  ): Promise<void> {
    try {
      debugLogger.log('[CallAI] Processing missed/rejected call with AI Assistant', {
        chatId,
        callType: callInfo.isMissed ? 'missed' : 'rejected',
        from: callMessage.from
      });

      // Create call-specific message context
      const callContext = this.createCallContextMessage(callInfo, callMessage);
      await this.processAIAssistantConversation(callMessage, callContext, chatId);

      // // Execute AI Assistant with call-specific configuration
      // await this.executeAIAssistantAnalysis({
      //   chatId,
      //   incomingMessage: callMessage,
      //   messageText: callContext,
      //   contextMessageCount: 5,
      //   maxRounds: 1,
      //   forceReply: true,
      //   isCallContext: true,
      //   callInfo: {
      //     type: callInfo.isMissed ? 'missed_call' : 'rejected_call',
      //     timestamp: callInfo.timestamp,
      //     from: callMessage.from,
      //     duration: callInfo.duration || 0
      //   }
      // });

      debugLogger.log('[CallAI] Successfully sent AI response for call');

    } catch (error) {
      debugLogger.error('[CallAI] Error processing call with AI Assistant:', error);
    }
  }

  /**
   * Create call context message for AI processing
   * Optimized prompt for missed/rejected call scenarios
   */
  private createCallContextMessage(callInfo: any, callMessage: ChatMessage): string {
    const callType = callInfo.isMissed ? 'missed call' : 'rejected call';
    const callerInfo = callMessage.notifyName || callMessage.pushname || callMessage.from?.split('@')[0];

    // Create detailed context about the call
    return `You just received a ${callType} from ${callerInfo}. ` +
      `The call ${callInfo.isMissed ? 'was not answered' : 'was rejected by the recipient'}. ` +
      `Please respond appropriately to this ${callType}. ` +
      `Consider the context: if this is a customer, provide helpful assistance. ` +
      `If this is a business contact, acknowledge their call professionally. ` +
      `Be concise and friendly in your response.`;
  }

  /**
   * Handle call state change event for missed/rejected calls
   * When a call ends (state=13), check if it was missed or rejected, then process with AI Assistant
   */
  public async handleCallStateChange(message: PostMessage): Promise<void> {
    try {
      const { id, stats } = message.payload;

      debugLogger.log('[CallStateChange] Processing call state change:', { id, stats });

      if (!this.WAPro) {
        debugLogger.error('[CallStateChange] WAPro service not available');
        return;
      }

      // State 13 indicates call end
      if (stats !== 13) {
        debugLogger.log('[CallStateChange] Call state is not 13 (ended), ignoring');
        return;
      }

      // Get call information using WAPro
      const callLogs = await this.WAPro.getCallLogs(20);
      const callInfo = callLogs.find(log => log.id.id === id);

      if (!callInfo) {
        debugLogger.warn('[CallStateChange] Call info not found for id:', id);
        return;
      }

      debugLogger.log('[CallStateChange] Call info:', callInfo);

      // Check if call was missed or rejected
      // isMissed: true for missed calls, isRejected: true for rejected calls
      if (callInfo.callOutcome !== "Missed" && callInfo.callOutcome !== "Rejected") {
        debugLogger.log('[CallStateChange] Call was not missed or rejected, ignoring');
        return;
      }

      debugLogger.log('[CallStateChange] Processing missed/rejected call with AI Assistant');

      // Get message ID from the call info
      const callLogMessage = await this.WAPro.getMessageById(callInfo.id._serialized);

      if (!callLogMessage) {
        debugLogger.warn('[CallStateChange] No message found for call:', callInfo.id._serialized);
        return;
      }

      debugLogger.log('[CallStateChange] Found message:', callLogMessage);
      // Convert message ID to ChatMessage

      // Get chat ID and contact data
      const chatId = callLogMessage.chatId;
      if (!chatId) {
        debugLogger.warn('[CallStateChange] No chat ID found in message');
        return;
      }

      // Get contact data to check AI Assistant enabled state
      debugLogger.log('[CallStateChange] Getting contact data for', chatId);
      const responseData = await ApiProxyService.getInstance().sendToIframe({
        type: 'GET_CONTACT_DATA_REQUEST',
        payload: {
          contactId: chatId,
        }
      });
      const contactData = responseData?.payload?.contactData;

      const callAutoReplyConfig = resolveCallAutoReplyConfig({
        callOutcome: callInfo.callOutcome,
        settings: AutoReplyService.getInstance().getCallAutoReplySettings(),
      });

      if (!callAutoReplyConfig?.enabled) {
        debugLogger.log('[CallStateChange] Call auto-reply is not enabled for this outcome, skipping call processing', {
          callOutcome: callInfo.callOutcome,
        });
        return;
      }

      if (callAutoReplyConfig.source === 'custom') {
        if (!callAutoReplyConfig.customMessage) {
          debugLogger.warn('[CallStateChange] Custom call auto-reply is enabled but message is empty');
          return;
        }

        await this.WAPro.sendMessage(chatId, callAutoReplyConfig.customMessage);
        debugLogger.log('[CallStateChange] Sent custom call auto-reply', {
          chatId,
          outcome: callAutoReplyConfig.outcome,
        });
        return;
      }

      await this.processCallWithAIAssistant(callLogMessage, callInfo, chatId);

    } catch (error) {
      debugLogger.error('[CallStateChange] Error processing call state change:', error);
    }
  }

}
