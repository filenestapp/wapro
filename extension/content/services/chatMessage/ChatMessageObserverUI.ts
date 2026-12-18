import { Singleton } from '../../utils/Singleton';
import { debugLogger } from '../../utils/debug';
import { scrollChatToBottom, getChatContainer, postMessageToWindow } from '../../utils/utils';
import { CustomData, WorkflowContext, ChatMessage } from '../../../src/types/whatsapp';
import { TranslateService } from '../TranslateService';
import { contentI18n, t } from '../i18nService';
import { ensureWAProThemeInjected } from '../../utils/style';
import { ensureWAProUI } from '../../utils/waProUI';
import { toast } from '../../utils/toastUtils';
import { TranslationCacheService } from '../TranslationCacheService';
import { PermissionService } from '../PermissionService';
import { ApiProxyService } from '../ApiProxyService';
import { iframeWorkflowService } from '../iframeWorkflowService';
import { WAProService } from '../WAProService';
import { MainUI } from '../ui/MainUI';
import { IconManager } from './managers/IconManager';
import { ButtonStyleManager } from './managers/ButtonStyleManager';
import { DropdownPositioner } from './utils/DropdownPositioner';
import { ExecutionTipManager } from './managers/ExecutionTipManager';
import { TranslationUIManager } from './managers/TranslationUIManager';
import { MessageTextExtractor } from './utils/MessageTextExtractor';
import { MediaAttachmentExtractor } from './utils/MediaAttachmentExtractor';
import { messageHasFunctionButtons, shouldInjectMessageFunctions } from './utils/MessageFunctionInjectionState.mjs';
import {
  findMessageLikeAncestor,
  isMessageLikeElement,
  isWAPlusMessageFunctionElement,
} from './utils/MessageMutationDetection.mjs';
import { findMessageFunctionInsertionPoint } from './utils/MessageInsertionPoint.mjs';
import {
  calculateScrollAnchorAdjustment,
  createScrollAnchorState,
} from './utils/ScrollAnchorCompensation.mjs';
import { EmailComposer } from './composers/EmailComposer';
import { ModalManager } from './modal/ModalManager';
import { TableEditor } from './editors/TableEditor';
import { MessageIdMappingService } from '../MessageIdMappingService';
import { MessageService } from '../message/MessageService';

const MESSAGE_ACTION_LABEL_KEYS: Record<string, string> = {
  copy: 'msgActionCopy',
  translate: 'msgActionTranslate',
  todo: 'msgActionTodo',
  summarize: 'msgActionSummarize',
  email: 'msgActionEmail',
  mail: 'msgActionEmail',
};

/** Readable label for a message action; unknown actions keep their own name. */
function messageActionLabel(name: string): string {
  const key = MESSAGE_ACTION_LABEL_KEYS[(name || '').toLowerCase()];
  return key ? t(key) : name;
}

/**
 * Place controls in the free space to the left of outgoing messages and right of incoming ones.
 * Current WhatsApp builds mark neither the classes nor the id, so the bubble's
 * position within its row decides when the old markers are missing.
 */
export function isOutgoingMessage(messageElement: HTMLElement, bubble: HTMLElement, rawId: string): boolean {
  if (messageElement.classList.contains('message-out') || messageElement.querySelector('.message-out')) return true;
  if (messageElement.classList.contains('message-in') || messageElement.querySelector('.message-in')) return false;
  if (rawId.startsWith('true_')) return true;
  if (rawId.startsWith('false_')) return false;
  const row = messageElement.getBoundingClientRect();
  const box = bubble.getBoundingClientRect();
  if (row.width > 0 && box.width > 0) {
    return box.left + box.width / 2 > row.left + row.width / 2;
  }
  return false;
}


export class ChatMessageObserverUI extends Singleton<ChatMessageObserverUI> {
  private processedMessages?: Set<string>;
  private processedMessageOrder: string[] = [];
  private readonly MAX_PROCESSED_MESSAGES = 300;
  private readonly MAX_MESSAGES_PER_UPDATE = 80;
  private readonly MESSAGE_VISIBILITY_MARGIN = 1000;
  private customData?: CustomData;
  private chatObserver?: MutationObserver;
  private observedRoot?: HTMLElement;
  private listenerAbort?: AbortController;
  private isFirstOpenChat: boolean = false;
  private debounceTimer: NodeJS.Timeout | null = null;
  private refreshRetryTimers: NodeJS.Timeout[] = [];
  private initialUpdateTimer: NodeJS.Timeout | null = null;
  private isUpdatingMessageFunctions: boolean = false;
  private hasPendingMessageFunctionUpdate: boolean = false;
  private pendingMessageFunctionContainer: HTMLElement | null = null;
  private pendingMessageCandidates = new Set<HTMLElement>();
  private translateService: TranslateService;
  private currentChatId?: string;
  private idMappingService: MessageIdMappingService;
  private iconManager: IconManager;
  private buttonManager: ButtonStyleManager;
  private dropdownPositioner: DropdownPositioner;
  private executionTipManager: ExecutionTipManager;
  private translationUIManager: TranslationUIManager;
  private messageTextExtractor: MessageTextExtractor;
  private mediaAttachmentExtractor: MediaAttachmentExtractor;
  private emailComposer: EmailComposer;
  private modalManager: ModalManager;
  private cacheService: TranslationCacheService;
  private waPro ?: WAProService;


  constructor() {
    super();
    this.translateService = TranslateService.getInstance();
    this.cacheService = TranslationCacheService.getInstance();
    this.idMappingService = MessageIdMappingService.getInstance();
    this.iconManager = IconManager.getInstance();
    this.buttonManager = ButtonStyleManager.getInstance();
    this.dropdownPositioner = DropdownPositioner.getInstance();
    this.executionTipManager = ExecutionTipManager.getInstance();
    this.translationUIManager = TranslationUIManager.getInstance();
    this.messageTextExtractor = MessageTextExtractor.getInstance();
    this.mediaAttachmentExtractor = MediaAttachmentExtractor.getInstance();
    this.emailComposer = EmailComposer.getInstance();
    this.modalManager = ModalManager.getInstance();
    ensureWAProThemeInjected();
  }


  public init(): void {
    this.processedMessages = new Set();
    this.processedMessageOrder = [];
    this.idMappingService.clearMemory();
    this.isFirstOpenChat = true;
    this.disconnect();
    if (this.debounceTimer) {
      const timer = this.debounceTimer;
      clearTimeout(timer);
    }
    this.clearRefreshRetryTimers();
    this.debounceTimer = null;
    this.customData = undefined;
    this.currentChatId = undefined;
  }

  public setCustomData(customData?: CustomData): void {
    this.customData = customData;
  }

  public getCustomData(): CustomData | undefined {
    return this.customData;
  }

  public setCurrentChatId(chatId?: string, waPro?: WAProService): void {
    this.currentChatId = chatId;
    this.waPro = waPro;
    if (chatId) {
      this.idMappingService.preloadForChat(chatId).catch((e: unknown) => {
        debugLogger.warn('[ChatMessage] Failed to preload ID mappings:', e);
      });
    }
  }

  public async showWorkflowConfirmation(options: any): Promise<any> {
    const originalMessage = options?.originalMessage || options?.incomingMessage || {
      id: options?.messageId || '',
      body: '',
    };
    const rawMessageId = originalMessage?.id?._serialized || originalMessage?.id || options?.messageId || '';
    const messageId = typeof rawMessageId === 'string' ? rawMessageId : String(rawMessageId || '');
    const chatId = options?.chatId || this.currentChatId || '';

    return await this.modalManager.showFunctionResultModal(
      {
        type: 'confirm',
        data: {
          title: options?.title,
          message: options?.message,
          confirmText: options?.confirmText,
          cancelText: options?.cancelText,
          showPreviousResult: options?.showPreviousResult,
          previousNodeResult: options?.previousNodeResult,
          workflowGraph: options?.workflowGraph,
        },
      },
      originalMessage,
      messageId,
      chatId,
      {
        name: options?.title || options?.nodeId || 'Workflow confirmation',
        action: null,
      },
      {
        showWorkflowSelector: false,
        showQuoteCheckbox: false,
      }
    );
  }

  // Update functions for visible messages
  private async queueMessageFunctionsUpdate(container?: HTMLElement | null): Promise<void> {
    if (this.isUpdatingMessageFunctions) {
      this.hasPendingMessageFunctionUpdate = true;
      this.pendingMessageFunctionContainer = container || this.pendingMessageFunctionContainer;
      return;
    }

    this.isUpdatingMessageFunctions = true;
    try {
      await this.updateMessageFunctions(container);
    } finally {
      this.isUpdatingMessageFunctions = false;
      if (this.hasPendingMessageFunctionUpdate || this.pendingMessageCandidates.size > 0) {
        const nextContainer = this.pendingMessageFunctionContainer || container;
        this.hasPendingMessageFunctionUpdate = false;
        this.pendingMessageFunctionContainer = null;
        void this.queueMessageFunctionsUpdate(nextContainer);
      }
    }
  }

  private async updateMessageFunctions(container?: HTMLElement | null): Promise<void> {
    try {
      // Permissions: if message functions not allowed, clear queued candidates and skip
      const perms = PermissionService.getInstance();
      if (!perms.has('messageFunctions')) {
        this.pendingMessageCandidates.clear();
        debugLogger.log('Permissions: message functions disabled');
        return;
      }

      const hasCustomFunctions = !!this.customData?.functions && this.customData.functions.length > 0;
      const shouldShowAIAutoReply = !!this.currentChatId;
      if (!hasCustomFunctions && !shouldShowAIAutoReply) {
        this.pendingMessageCandidates.clear();
        debugLogger.log('No functions to display for current chat');
        return;
      }

      if (!container) {
        container = getChatContainer();
      }
      if (!container) {
        this.pendingMessageCandidates.clear();
        debugLogger.log('Chat container not found');
        return;
      }

      // debugLogger.log('Updating message functions');

      const observer = this.chatObserver;
      const messages = this.getCandidateMessages(container);
      const scrollAnchor = this.captureScrollAnchor(container, messages);
      let processedCount = 0;
      let skippedCount = 0;
      for (const messageElement of messages) {
        if (observer !== this.chatObserver) return;
        const rawId = messageElement.getAttribute('data-id') || messageElement.getAttribute('data-message-id');
        if (rawId) {
          this.removeStaleMessageFunctions(messageElement, rawId);
          const messageId = await this.idMappingService.resolveCached(rawId);
          if (observer !== this.chatObserver) return;

          // WhatsApp virtualizes/rebuilds message DOM during scroll. A raw id can be
          // processed while the current DOM node no longer contains our buttons.
          if (!shouldInjectMessageFunctions(rawId, this.processedMessages, messageElement as HTMLElement)) {
            skippedCount++;
            continue;
          }

          // Process message and add to cache
          if (await this.addFunctionButtonsToMessage(messageElement as HTMLElement, messageId, rawId)) {
            this.markMessageProcessed(rawId);
            processedCount++;
          }
        }
      }
      this.restoreScrollAnchor(container, scrollAnchor);

      debugLogger.log(`Message processing complete: ${processedCount} processed, ${skippedCount} skipped`);
      // this.scrollChatToBottom(container);
    } catch (error) {
      this.pendingMessageCandidates.clear();
      debugLogger.error('Error updating message functions:', error);
    }
  }

  private getCandidateMessages(container: HTMLElement): HTMLElement[] {
    const pendingCandidates = this.consumePendingMessageCandidates(container);
    if (pendingCandidates.length > 0) {
      return pendingCandidates;
    }

    const allMessages = Array.from(container.querySelectorAll('[data-id], [data-message-id]')) as HTMLElement[];
    if (allMessages.length <= this.MAX_MESSAGES_PER_UPDATE) {
      return allMessages;
    }

    const containerRect = container.getBoundingClientRect();
    const minTop = containerRect.top - this.MESSAGE_VISIBILITY_MARGIN;
    const maxBottom = containerRect.bottom + this.MESSAGE_VISIBILITY_MARGIN;
    const visibleMessages = allMessages.filter((message) => {
      const rect = message.getBoundingClientRect();
      return rect.bottom >= minTop && rect.top <= maxBottom;
    });

    return this.takeCandidateBatch(visibleMessages.length > 0 ? visibleMessages : allMessages);
  }

  private collectMessageCandidates(root: HTMLElement): HTMLElement[] {
    if (isWAPlusMessageFunctionElement(root)) {
      return [];
    }

    const candidates: HTMLElement[] = [];
    const ancestor = findMessageLikeAncestor(root);
    if (ancestor instanceof HTMLElement) {
      candidates.push(ancestor);
    }
    root.querySelectorAll('[data-id], [data-message-id]').forEach((node) => {
      if (node instanceof HTMLElement) {
        candidates.push(node);
      }
    });
    return candidates;
  }

  private consumePendingMessageCandidates(container: HTMLElement): HTMLElement[] {
    const candidates = Array.from(this.pendingMessageCandidates)
      .filter((candidate) => candidate.isConnected && container.contains(candidate));
    this.pendingMessageCandidates.clear();
    return this.takeCandidateBatch(candidates);
  }

  private takeCandidateBatch(candidates: HTMLElement[]): HTMLElement[] {
    if (candidates.length <= this.MAX_MESSAGES_PER_UPDATE) {
      return candidates;
    }

    const batch = candidates.slice(0, this.MAX_MESSAGES_PER_UPDATE);
    candidates.slice(this.MAX_MESSAGES_PER_UPDATE).forEach((candidate) => {
      this.pendingMessageCandidates.add(candidate);
    });
    return batch;
  }

  private markMessageProcessed(rawId: string): void {
    if (!this.processedMessages) {
      return;
    }
    if (this.processedMessages.has(rawId)) {
      return;
    }
    this.processedMessages.add(rawId);
    this.processedMessageOrder.push(rawId);
    while (this.processedMessageOrder.length > this.MAX_PROCESSED_MESSAGES) {
      const oldestId = this.processedMessageOrder.shift();
      if (oldestId) {
        this.processedMessages.delete(oldestId);
      }
    }
  }

  private unmarkMessageProcessed(rawId: string): void {
    if (!this.processedMessages?.delete(rawId)) {
      return;
    }
    const index = this.processedMessageOrder.indexOf(rawId);
    if (index >= 0) {
      this.processedMessageOrder.splice(index, 1);
    }
  }

  private removeStaleMessageFunctions(messageElement: HTMLElement, rawId: string): void {
    const insertionPoint = this.findInsertionPoint(messageElement);
    messageElement.querySelectorAll('.wa-plus-message-functions').forEach((functionsContainer) => {
      if (functionsContainer.closest('[data-id], [data-message-id]') !== messageElement) return;
      const storedRawId = functionsContainer.getAttribute('data-wa-plus-raw-id');
      const belongsToAnotherMessage = Boolean(storedRawId && storedRawId !== rawId);
      const isOutsideStableBubble = Boolean(
        insertionPoint && functionsContainer.parentElement !== insertionPoint,
      );

      if (belongsToAnotherMessage || isOutsideStableBubble) {
        functionsContainer.remove();
      }
    });
  }

  private async resolveMessageIdForAction(messageId: string): Promise<string> {
    if (!messageId || !this.currentChatId || !this.waPro) {
      return messageId;
    }
    return this.idMappingService.resolve(
      messageId,
      this.currentChatId,
      (chatId, opts) => this.waPro!.getChatMessage(chatId, opts, false),
    );
  }

  private captureScrollAnchor(container: HTMLElement, messages: Element[] | NodeListOf<Element>): {
    active: boolean;
    anchor: Element | null;
    beforeTop: number | null;
  } {
    return createScrollAnchorState(container, messages);
  }

  private restoreScrollAnchor(
    container: HTMLElement,
    anchorState: { active: boolean; anchor: Element | null; beforeTop: number | null }
  ): void {
    if (!anchorState.active || !anchorState.anchor?.isConnected || anchorState.beforeTop === null) {
      return;
    }

    const afterTop = anchorState.anchor.getBoundingClientRect().top;
    const adjustment = calculateScrollAnchorAdjustment(anchorState.beforeTop, afterTop);
    if (adjustment !== 0) {
      container.scrollTop += adjustment;
    }
  }

  private async addFunctionButtonsToMessage(
    messageElement: HTMLElement,
    messageId: string,
    rawId: string,
  ): Promise<boolean> {
    try {
      const observer = this.chatObserver;
      if (messageHasFunctionButtons(messageElement)) {
        return false; // Already processed
      }
      // debugLogger.log('Adding function buttons to message', messageId,messageElement);
      // Create function buttons container
      // A small bar that only shows while the message is hovered or focused.
      const functionsContainer = document.createElement('div');
      functionsContainer.className = 'wa-plus-message-functions';
      functionsContainer.setAttribute('role', 'toolbar');
      functionsContainer.setAttribute('aria-label', t('msgActionsLabel'));

      // Add function buttons
      if (this.customData?.functions) {
        for (const func of this.customData.functions) {
          const button = await this.createFunctionButton(func, messageId, messageElement);
          functionsContainer.appendChild(button);
        }
      }

      const aiAutoReplyButton = await this.createAIAutoReplyButton(messageId, messageElement);
      functionsContainer.appendChild(aiAutoReplyButton);

      // Add plus button for more actions
      const plusButton = await this.createPlusButton(messageId, messageElement);
      functionsContainer.appendChild(plusButton);

      // WhatsApp can recycle a row while the async icon creation is in progress.
      const currentId = messageElement.getAttribute('data-id') || messageElement.getAttribute('data-message-id');
      if (observer !== this.chatObserver || currentId !== rawId || !messageElement.isConnected ||
          !PermissionService.getInstance().has('messageFunctions')) {
        return false;
      }

      const insertionPoint = this.findInsertionPoint(messageElement);
      const owner = insertionPoint?.closest('[data-id], [data-message-id]');
      if (!insertionPoint || !insertionPoint.isConnected || owner !== messageElement) {
        return false;
      }

      // A concurrent render can have restored the controls while this task awaited icons.
      if (messageHasFunctionButtons(messageElement)) {
        return false;
      }

      if (messageId) {
        functionsContainer.setAttribute('data-wa-plus-message-id', messageId);
      }
      functionsContainer.setAttribute('data-wa-plus-raw-id', rawId);

      // WhatsApp re-renders its own elements' classes, so the side is marked on our bar.
      functionsContainer.dataset.side = isOutgoingMessage(messageElement, insertionPoint, rawId) ? 'out' : 'in';
      // A recycled row can change ID before the mutation debounce runs.
      functionsContainer.addEventListener('click', (event) => {
        const id = messageElement.getAttribute('data-id') || messageElement.getAttribute('data-message-id');
        if (this.chatObserver !== observer || id !== rawId || !PermissionService.getInstance().has('messageFunctions')) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, true);
      insertionPoint.appendChild(functionsContainer);
      if (this.observedRoot && messageElement.matches(':hover')) {
        this.positionActions(this.observedRoot, messageElement);
      }
      return true;
    } catch (error) {
      debugLogger.error('Error adding function buttons to message:', error);
      return false;
    }
  }

  private findInsertionPoint(messageContainer: HTMLElement): HTMLElement | null {
    return findMessageFunctionInsertionPoint(messageContainer) as HTMLElement | null;
  }

  // Create a single function button
  private async createFunctionButton(func: any, messageId: string, messageElement: HTMLElement): Promise<HTMLElement> {
    // SVG icon mapping for common function names
    const iconMap: Record<string, string> = {
      'copy': 'copy',
      'translate': 'translate',
      'summarize': 'summarize',
      'email': 'email',
      'todo': 'list-todo',
      'zoho': 'zoho',
      'default': 'settings',
      'quotation': 'circle-dollar-sign',
      'alarmclock': 'alarm-clock',
      'mic': 'mic',
      'camera': 'camera',
      'video': 'video',
      'calendardays': 'calendar-days',
      'workflow': 'workflow',
      'plus': 'plus',
      'zap': 'zap',
      'languages': 'languages',
      'filetext': 'file-text',
      'messagesquare': 'message-square',
      'bot': 'bot',
      'settings': 'settings',
      'checksquare': 'check-square',
      'contacticon': 'contact-icon',
      'listtodo': 'list-todo',
      'circledollarsign': 'circle-dollar-sign',
      'contact': 'contact',
      'book': 'book',
      'more': 'chevron-down',
      'mail':'email'
    };

    const button = document.createElement('button');
    button.className = `wa-plus-function-btn wa-plus-function-${func.name}`;

    // Load SVG icon
    const iconName = func.icon || func.name;
    const svgIcon = await this.iconManager.loadSVGIcon(iconMap[iconName.toLowerCase()] || 'settings');
    button.innerHTML = svgIcon;
    button.type = 'button';
    const label = messageActionLabel(func.name);
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('data-action', func.action);


    // Set SVG dimensions for consistency
    this.iconManager.setSVGDimensions(button);



    button.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Per-function permission gates
      const perms = PermissionService.getInstance();
      const name = (func.name || '').toLowerCase();
      if (name === 'translate' && !perms.has('translate')) {
        toast.error('No permission');
        return;
      }
      if (name === 'email' && !perms.has('email' as any)) {
        toast.error('No permission');
        return;
      }
      if (name !== 'translate' && name !== 'email' && !perms.has('messageFunctions')) {
        toast.error('No permission');
        return;
      }
      const messageText = this.messageTextExtractor.extractSelectableText(messageElement);
      this.handleFunctionClick(func, button, messageId, messageText, messageElement);
    };

    return button;
  }

  private async createAIAutoReplyButton(messageId: string, messageElement: HTMLElement): Promise<HTMLElement> {
    const button = document.createElement('button');
    button.className = 'wa-plus-function-btn wa-plus-function-ai-autoreply';
    button.type = 'button';
    button.title = t('msgActionAiReply');
    button.setAttribute('aria-label', t('msgActionAiReply'));
    button.setAttribute('data-action', 'ai-autoreply');

    const botIcon = await this.iconManager.loadSVGIcon('bot');
    button.innerHTML = botIcon;


    this.iconManager.setSVGDimensions(button);



    button.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();

      const messageText = this.messageTextExtractor.extractSelectableText(messageElement);
      await this.handleAIAutoReplyClick(button, messageId, messageText);
    };

    return button;
  }

  private async handleAIAutoReplyClick(
    button: HTMLElement,
    messageId: string,
    messageText: string
  ): Promise<void> {
    const originalContent = button.innerHTML;
    const originalTitle = button.title;
    let resetInFinally = true;

    try {
      if (!this.currentChatId) {
        toast.error('Please select a chat first');
        return;
      }

      await this.buttonManager.showLoadingState(button);
      const resolvedMessageId = await this.resolveMessageIdForAction(messageId);

      let incomingMessage = await this.waPro?.getMessageById(resolvedMessageId);
      if (!incomingMessage) {
        const currentUser = MainUI.getInstance().currentUser;
        incomingMessage = {
          id: resolvedMessageId,
          serialized: resolvedMessageId,
          fromMe: currentUser?.id === this.currentChatId,
          from: this.currentChatId,
          to: currentUser?.id || '',
          chatId: this.currentChatId || '',
          body: messageText,
          type: 'chat',
          timestamp: Math.floor(Date.now() / 1000),
        } as ChatMessage;
      }

      const parsedMessage = await MessageService.getInstance()
        .setWAPro(this.waPro!)
        .parseMessage(incomingMessage);
      const body = this.getAIAutoReplyMessageBody(parsedMessage, messageText);

      if (!body) {
        toast.error('No message content to process');
        return;
      }

      const draft = await MessageService.getInstance()
        .setWAPro(this.waPro!)
        .processAIAssistantConversation(
          parsedMessage,
          body,
          this.currentChatId,
          this.customData,
          {
            mode: 'draft',
            contextCount: 10,
            contextMessageId: resolvedMessageId,
            useAnimation: false,
          }
        );

      if (draft) {
        await this.buttonManager.showSuccessState(button);
        toast.success('AI reply filled in input box');
        resetInFinally = false;
        setTimeout(() => {
          this.buttonManager.resetButtonState(button, originalContent, originalTitle);
        }, 1200);
      } else {
        await this.buttonManager.showErrorState(button);
        toast.error('Failed to generate AI reply');
        resetInFinally = false;
        setTimeout(() => {
          this.buttonManager.resetButtonState(button, originalContent, originalTitle);
        }, 1500);
      }
    } catch (error) {
      debugLogger.error('[ChatMessage] AI AutoReply error:', error);
      await this.buttonManager.showErrorState(button);
      toast.error('Failed to generate AI reply');
      resetInFinally = false;
      setTimeout(() => {
        this.buttonManager.resetButtonState(button, originalContent, originalTitle);
      }, 1500);
    } finally {
      if (resetInFinally && (button as HTMLButtonElement).disabled) {
        this.buttonManager.resetButtonState(button, originalContent, originalTitle);
      }
    }
  }

  private getAIAutoReplyMessageBody(message: ChatMessage, fallbackText: string): string {
    if (typeof message.body === 'string' && message.body.trim()) {
      return message.body.trim();
    }
    if (typeof message.caption === 'string' && message.caption.trim()) {
      return message.caption.trim();
    }
    return fallbackText.trim();
  }

  // Create plus button for more actions dropdown
  private async createPlusButton(messageId: string, messageElement: HTMLElement): Promise<HTMLElement> {
    const button = document.createElement('button');
    button.className = 'wa-plus-function-btn wa-plus-function-more';
    button.type = 'button';
    button.title = t('msgActionMore');
    button.setAttribute('aria-label', t('msgActionMore'));
    button.setAttribute('aria-haspopup', 'menu');
    // Store reference for action feedback
    (button as any).isPlusButton = true;

    // Load plus icon
    const plusIcon = await this.iconManager.loadSVGIcon('more');
    button.innerHTML = plusIcon;


    // Set SVG dimensions for consistency
    this.iconManager.setSVGDimensions(button);



    button.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();

      // Toggle dropdown
      const existingDropdown = document.querySelector('.wa-plus-actions-dropdown');
      if (existingDropdown) {
        existingDropdown.remove();
        return;
      }

      await this.showActionsDropdown(button, messageId, messageElement);
    };

    return button;
  }

  // Show actions dropdown
  private async showActionsDropdown(button: HTMLElement, messageId: string, messageElement: HTMLElement): Promise<void> {
    try {
      // Get all actions from iframe
      const response = await ApiProxyService.getInstance().sendToIframe({
        type: 'LIST_ACTIONS_REQUEST',
        response: 'LIST_ACTIONS_RESPONSE'
      });

      if (!response.payload?.success || !response.payload?.data) {
        toast.error('Failed to load actions');
        return;
      }

      const allActions = response.payload.data;
      const existingFunctions = this.customData?.functions || [];

      // Filter out actions that are already in customData.functions
      const existingFunctionNames = new Set(existingFunctions.map((f: any) => f.name));
      const availableActions = allActions.filter((action: any) => !existingFunctionNames.has(action.name));

      if (availableActions.length === 0) {
        toast.info('No more actions available');
        return;
      }

      // Create dropdown
      const dropdown = document.createElement('div');
      dropdown.className = 'wa-plus-actions-dropdown';
      dropdown.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        background: white;
        border: 1px solid #e0e0e0;
        border-radius: 12px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.2);
        padding: 8px;
        z-index: 2147483647;
        max-height: 420px;
        overflow: hidden;
        min-width: 220px;
        visibility: hidden;  // Hide initially to measure
      `;

      // Create header
      const header = document.createElement('div');
      header.style.cssText = `
        padding: 8px 12px;
        font-size: 13px;
        font-weight: 600;
        color: #333;
        border-bottom: 1px solid #e0e0e0;
        margin-bottom: 8px;
      `;
      header.textContent = contentI18n.t('moreActions');
      dropdown.appendChild(header);

      // Create scrollable container for action items
      const actionsContainer = document.createElement('div');
      actionsContainer.style.cssText = `
        max-height: 340px;
        overflow-y: auto;
        overflow-x: hidden;
        padding-right: 4px;
      `;

      // Limit to maximum 8 actions
      const maxActionsToShow = 8;
      const actionsToShow = availableActions.slice(0, maxActionsToShow);

      debugLogger.log('[Dropdown] Total actions:', availableActions.length, 'Showing:', actionsToShow.length);

      // Create action items (max 8)
      for (const action of actionsToShow) {
        const actionItem = await this.createActionItem(action, messageId, messageElement, dropdown, button);
        actionsContainer.appendChild(actionItem);
      }

      dropdown.appendChild(actionsContainer);

      // Insert to DOM first to measure
      document.body.appendChild(dropdown);

      // Get dropdown dimensions
      const dropdownRect = dropdown.getBoundingClientRect();
      const dropdownHeight = dropdownRect.height;

      debugLogger.log('[Dropdown] Dropdown height:', dropdownHeight);

      // Calculate position using DropdownPositioner
      const position = this.dropdownPositioner.calculatePosition(button, dropdownHeight);

      // Set initial position
      dropdown.style.top = `${position.top}px`;
      dropdown.style.left = `${position.left}px`;
      dropdown.style.visibility = 'visible';  // Show dropdown

      debugLogger.log('[Dropdown] Position applied:', { top: position.top, left: position.left });

      // Adjust horizontal position if would go off right edge
      setTimeout(() => {
        const rect = dropdown.getBoundingClientRect();
        const windowWidth = window.innerWidth;
        if (rect.right > windowWidth - 20) {
          const buttonRect = button.getBoundingClientRect();
          const adjustedLeft = this.dropdownPositioner.adjustHorizontalPosition(
            position.left,
            rect.width,
            {
              top: buttonRect.top,
              bottom: buttonRect.bottom,
              left: buttonRect.left,
              right: buttonRect.right,
              height: buttonRect.height,
              width: buttonRect.width,
              centerY: buttonRect.top + buttonRect.height / 2
            },
            windowWidth
          );
          dropdown.style.left = `${adjustedLeft}px`;
          debugLogger.log('[Dropdown] Adjusted left to avoid overflow:', adjustedLeft);
        }
      }, 0);

      // Close dropdown when clicking outside
      const closeDropdown = (e: MouseEvent) => {
        if (!dropdown.contains(e.target as Node) && e.target !== button) {
          dropdown.remove();
          document.removeEventListener('click', closeDropdown);
        }
      };
      setTimeout(() => {
        document.addEventListener('click', closeDropdown);
      }, 100);

    } catch (error) {
      debugLogger.error('Error showing actions dropdown:', error);
      toast.error('Failed to load actions');
    }
  }
  // Create action item for dropdown
  private async createActionItem(action: any, messageId: string, messageElement: HTMLElement, dropdown: HTMLElement, plusButton: HTMLElement): Promise<HTMLElement> {
    const item = document.createElement('div');
    item.className = 'wa-plus-action-item';

    item.style.cssText = `
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      cursor: pointer;
      border-radius: 8px;
      transition: background 0.2s ease;
      font-size: 13px;
      color: #333;
    `;

    // Load icon for action
    const iconMap: Record<string, string> = {
      'copy': 'copy',
      'translate': 'translate',
      'summarize': 'summarize',
      'email': 'email',
      'todo': 'list-todo',
      'zoho': 'zoho',
      'default': 'settings',
      'quotation': 'circle-dollar-sign',
      'alarmclock': 'alarm-clock',
      'mic': 'mic',
      'camera': 'camera',
      'video': 'video',
      'calendardays': 'calendar-days',
      'workflow': 'workflow',
      'plus': 'plus',
      'zap': 'zap',
      'languages': 'languages',
      'filetext': 'file-text',
      'messagesquare': 'message-square',
      'bot': 'bot',
      'settings': 'settings',
      'checksquare': 'check-square',
      'contacticon': 'contact-icon',
      'listtodo': 'list-todo',
      'circledollarsign': 'circle-dollar-sign',
      'contact': 'contact',
      'book': 'book',
      'more': 'chevron-down',
      'mail': 'email'
    };

    const iconName = action.icon || action.name;
    const svgIcon = await this.iconManager.loadSVGIcon(iconMap[iconName.toLowerCase()] || 'settings');

    const iconSpan = document.createElement('span');
    iconSpan.innerHTML = svgIcon;
    iconSpan.style.cssText = `
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
    `;
    this.iconManager.setSVGDimensions(iconSpan);

    const nameSpan = document.createElement('span');
    nameSpan.textContent = action.name;

    item.appendChild(iconSpan);
    item.appendChild(nameSpan);

    // Hover effect
    item.onmouseover = () => {
      item.style.background = '#f5f5f5';
    };

    item.onmouseout = () => {
      item.style.background = '';
    };

    // Click handler - same logic as createFunctionButton
    item.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();

      dropdown.remove();

      // Permission checks
      const perms = PermissionService.getInstance();
      const name = (action.name || '').toLowerCase();
      if (name === 'translate' && !perms.has('translate')) {
        toast.error('No permission');
        return;
      }
      if (name === 'email' && !perms.has('email' as any)) {
        toast.error('No permission');
        return;
      }
      if (name !== 'translate' && name !== 'email' && !perms.has('messageFunctions')) {
        toast.error('No permission');
        return;
      }

      const messageText = this.messageTextExtractor.extractSelectableText(messageElement);

      // Show execution tip on plus button (no auto-remove, will be removed after showing result)
      const tipElement = await this.executionTipManager.showTip(plusButton, {
        actionName: action.name
        // Don't set duration here - let it stay until we show success/error
      });

      // Create a temporary button for feedback
      const tempButton = document.createElement('button');
      try {
        await this.handleFunctionClick(action, tempButton, messageId, messageText, messageElement);
        // Execution completed, change tip to success state
        await this.executionTipManager.updateToSuccess(tipElement);

        // Remove tip after showing success state for 2 seconds
        setTimeout(() => {
          this.executionTipManager.removeTip(tipElement);
        }, 2000);
      } catch (error) {
        // Execution failed, change tip to error state
        await this.executionTipManager.updateToError(tipElement, error as Error);

        // Remove tip after showing error state for 3 seconds (longer for error messages)
        setTimeout(() => {
          this.executionTipManager.removeTip(tipElement);
        }, 3000);
      }
    };

    return item;
  }

  // Handle function button click
  private async handleFunctionClick(func: any, button: HTMLElement, messageId: string, messageText: string, _messageElement: HTMLElement): Promise<void> {
    try {
      debugLogger.log('Function clicked:', func);
      const functionName = String(func?.name || '').toLowerCase();
      const needsResolvedMessageId = !['copy', 'todo', 'translate'].includes(functionName);
      const actionMessageId = needsResolvedMessageId
        ? await this.resolveMessageIdForAction(messageId)
        : messageId;

      postMessageToWindow({
        type: 'FUNCTION_CLICKED',
        payload: {
          func,
          messageId: actionMessageId,
          messageText,
        },
      });

      // Direct communication - function handling can be implemented here
      switch (func.name) {
        case 'copy':
          // Copy text to clipboard
          await navigator.clipboard.writeText(messageText);

          // Show visual feedback
          const originalContent = button.innerHTML;
          const checkIcon = await this.iconManager.loadSVGIcon('check');
          button.innerHTML = checkIcon;
          button.style.color = 'var(--wapro-grape-text, #5B3BEA)';

          // Set SVG dimensions for consistency
          this.iconManager.setSVGDimensions(button);

          // Reset button after 1 second
          setTimeout(() => {
            button.innerHTML = originalContent;
            button.style.color = '';
          }, 1000);
          break;
        case 'translate':
          await this.handleTranslateMessage(func, button, actionMessageId, messageText, _messageElement);
          break;
        case 'email':
          await this.handleEmailMessage(func, button, actionMessageId, messageText, _messageElement);
          break;
        case 'todo':
          await this.handleTodo(func, button, actionMessageId, messageText);
          break;
        default:
          // Handle other functions 
          await this.handleDefaultFunction(func, button, actionMessageId, messageText, _messageElement);
          break;
      }

    } catch (error) {
      debugLogger.error('Error handling function click:', error);
    }
  }

  // Handle translate message
  private async handleTranslateMessage(
    func: any,
    button: HTMLElement,
    messageId: string,
    messageText: string,
    messageElement: HTMLElement
  ): Promise<void> {
    try {
      debugLogger.log('Starting translation for message:', messageText.substring(0, 50) + '...');

      // Validate input
      if (!messageText?.trim()) {
        this.translationUIManager.showTranslationError(messageElement, 'No text to translate');
        return;
      }

      // Check if translation already exists - toggle visibility
      const existingTranslation = messageElement.querySelector('.wa-plus-translation') as HTMLElement;
      if (existingTranslation) {
        const isVisible = existingTranslation.style.display !== 'none';
        existingTranslation.style.display = isVisible ? 'none' : 'block';
        const translateIcon = await this.iconManager.loadSVGIcon('translate');
        button.innerHTML = translateIcon;

        // Set SVG dimensions for consistency
        this.iconManager.setSVGDimensions(button);

        button.title = isVisible ? 'Show Translation' : 'Hide Translation';
        return;
      }

      // Show loading state with enhanced animation
      const originalContent = button.innerHTML;
      const originalTitle = button.title;
      this.buttonManager.showLoadingState(button);

      // Get target language from user preferences or default to Chinese
      const targetLanguage = contentI18n.getCurrentLanguage();

      // Perform translation
      const result = await this.translateService.translateMessage(
        messageId,
        messageText,
        targetLanguage,
        this.currentChatId || ''
      );

      // Reset button state
      this.buttonManager.resetButtonState(button, originalContent, originalTitle);

      if (result.success && result.translatedText) {
        // Convert TranslateService.TranslationResult to TranslationUIManager.TranslationResult
        const translationResult = {
          translatedText: result.translatedText,
          sourceLanguage: result.sourceLanguage,
          targetLanguage: result.targetLanguage,
          confidence: result.confidence
        };
        this.translationUIManager.showTranslationResult(messageElement, translationResult);
        const translateIcon = await this.iconManager.loadSVGIcon('translate');
        button.innerHTML = translateIcon;

        // Set SVG dimensions for consistency
        this.iconManager.setSVGDimensions(button);

        button.title = 'Hide Translation';
        // scrollChat(messageElement, 40);
      } else {
        toast.error(`Translation failed: ${result.error || 'Unknown error'}`);
        // this.translationUIManager.showTranslationError(messageElement, result.error || 'Translation failed');
      }
    } catch (error) {
      debugLogger.error('Translation error:', error);

      // Reset button state
      const translateIcon = await this.iconManager.loadSVGIcon('translate');
      this.buttonManager.resetButtonState(button, translateIcon, 'Translate Message');

      this.translationUIManager.showTranslationError(messageElement, 'Translation service unavailable');
    }
  }

  // Handle email message
  private async handleEmailMessage(
    func: any,
    button: HTMLElement,
    messageId: string,
    messageText: string,
    messageElement: HTMLElement
  ): Promise<void> {
    try {
      debugLogger.log('Starting email composition for message:', messageId);

      // Show loading state
      const originalContent = button.innerHTML;
      const originalTitle = button.title;
      this.buttonManager.showLoadingState(button);

      // Extract message content
      const emailContent = await this.extractMessageContent(messageElement, messageId);

      // Reset button state
      this.buttonManager.resetButtonState(button, originalContent, originalTitle);

      // Create email
      await this.emailComposer.composeEmail(emailContent);

      // Show success feedback
      const checkIcon = await this.iconManager.loadSVGIcon('check');
      button.innerHTML = checkIcon;
      button.style.color = 'var(--wapro-grape-text, #5B3BEA)';

      // Set SVG dimensions for consistency
      this.iconManager.setSVGDimensions(button);

      setTimeout(() => {
        button.innerHTML = originalContent;
        button.style.color = '';
      }, 1500);

    } catch (error) {
      debugLogger.error('Email composition error:', error);

      // Reset button state
      const emailIcon = await this.iconManager.loadSVGIcon('email');
      this.buttonManager.resetButtonState(button, emailIcon, 'Email Message');

      toast.error(`Failed to compose email: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // Handle default function click
  private async handleDefaultFunction(
    func: any,
    button: HTMLElement,
    messageId: string,
    messageText: string,
    messageElement: HTMLElement
  ): Promise<void> {
    // Show loading state
    const originalContent = button.innerHTML;
    const originalTitle = button.title;

    try {
      debugLogger.log('Handling default function:', func.name);
      let incomingMessage = await this.waPro?.getMessageById(messageId);
      if(!incomingMessage) {
        const currentUser = MainUI.getInstance().currentUser;
        incomingMessage = {
          id: messageId,
          fromMe: currentUser?.id === this.currentChatId ,
          from: this.currentChatId,
          to: currentUser?.id || '',
          chatId: this.currentChatId || '',
          body: messageText,
          type: 'chat',
        } as ChatMessage;
      }
      incomingMessage = await this.hydrateQuotedMessage(incomingMessage, messageElement);


      // Generate cache key for this function call
      const cacheKey = this.generateFunctionCacheKey(func.id || func.name, messageId, messageText);
      
      // Check for cached result first
      const cachedResult = await this.cacheService.getCachedFunctionResult(cacheKey);
      if (cachedResult) {
        debugLogger.log('Function result cache hit:', cacheKey);
        const responseData = cachedResult.data;

        // Check if the cached response has an error code
        if (responseData && typeof responseData === 'object' && responseData.code !== undefined) {
          if (responseData.code !== 0) {
            const reason = responseData.reason || contentI18n.t('unknownError');
            toast.error(reason);

            // Clean up execution tip before returning
            this.executionTipManager.removeAllTips();

            // Reset button state after showing error toast
            this.buttonManager.resetButtonState(button, originalContent, originalTitle);
            return;
          }
        }

        try {
          // If cached data has success=false, show empty table editor
          let dataToShow = responseData;
          if (responseData && typeof responseData === 'object' && responseData.success === false) {
            debugLogger.log('Cached result has success=false, showing empty table editor');
            // Create empty table structure
            dataToShow = {
              type: 'table',
              keys: [],
              names: [],
              items: []
            };
          }

          // Create clear cache and re-execute function
          const clearCacheAndReexecute = async () => {
            try {
              // Clear the cache
              await this.cacheService.deleteCachedFunctionResult(cacheKey);
              debugLogger.log('[ChatMessage] Cache cleared for:', cacheKey);

              // Remove any existing execution tips before re-executing
              this.executionTipManager.removeAllTips();

              // Find the plus button for this message
              const functionsContainer = messageElement.querySelector('.wa-plus-message-functions') as HTMLElement;
              let plusButton: HTMLElement | null = null;

              if (functionsContainer) {
                plusButton = functionsContainer.querySelector('.wa-plus-function-more') as HTMLElement;
              }

              if (plusButton) {
                // Show new execution tip
                const tipElement = await this.executionTipManager.showTip(plusButton, {
                  actionName: func.name
                });

                try {
                  // Re-execute the function
                  await this.handleFunctionClick(func, button, messageId, messageText, messageElement);

                  // Execution completed, change tip to success state
                  await this.executionTipManager.updateToSuccess(tipElement);

                  // Remove tip after showing success state for 2 seconds
                  setTimeout(() => {
                    this.executionTipManager.removeTip(tipElement);
                  }, 2000);
                } catch (error) {
                  // Execution failed, change tip to error state
                  await this.executionTipManager.updateToError(tipElement, error as Error);

                  // Remove tip after showing error state for 3 seconds
                  setTimeout(() => {
                    this.executionTipManager.removeTip(tipElement);
                  }, 3000);
                }
              } else {
                // Fallback: just execute without tip if plus button not found
                debugLogger.warn('[ChatMessage] Plus button not found, executing without tip');
                await this.handleFunctionClick(func, button, messageId, messageText, messageElement);
              }
            } catch (error) {
              debugLogger.error('[ChatMessage] Error in clearCacheAndReexecute:', error);
              throw error;
            }
          };

          await this.modalManager.showFunctionResultModal(
            dataToShow,
            incomingMessage,
            messageId,
            this.currentChatId!,
            func,
            {
              isCached: true,
              cacheKey,
              clearCacheAndReexecute,
              showWorkflowSelector: true,
              functionName: func.name,
              messageText
            }
          );
        } catch (modalError) {
          debugLogger.error('Modal error (cached):', modalError);
          // Even if modal fails, show a success message
          toast.success(contentI18n.t('functionExecuted'));
        }
        // Reset button state after showing modal with cached result
        this.buttonManager.resetButtonState(button, originalContent, originalTitle);
        return;
      }

      this.buttonManager.showLoadingState(button);

      // Prepare context messages if needed
      const actionConfig = func.action && typeof func.action === 'object' ? func.action : null;
      const contextCount = actionConfig?.contextCount || 0;

      let contextMessages: ChatMessage[] | undefined = undefined;
      if (contextCount > 0) {
        contextMessages = await this.translateService.getFormattedChatContext(
          this.currentChatId || '',
          messageId,
          contextCount
        );
      }
      

      // Execute workflow via iframe workflow service
      const workflowContext: WorkflowContext = {
        incomingMessage,
        chatId: this.currentChatId || '',
        contextMessages,
      };

      const result = await iframeWorkflowService.executeWorkflowViaIframe(func.id || func.name, workflowContext);

      // Reset button state
      this.buttonManager.resetButtonState(button, originalContent, originalTitle);

      debugLogger.log('Function execution result:', result);

      // Handle successful response
      if (result.code === 0) {
        debugLogger.log('Function executed successfully');

        // Cache successful result when code is 0, and only if it can be rendered again later.
        // If the payload cannot be rendered (e.g. table data is structurally invalid),
        // caching it would make every subsequent click hit the broken cache and keep failing.
        if (result.data && typeof result.data === 'object' && this.isCacheableResultData(result.data)) {
          debugLogger.log('Caching successful result with code=0');
          await this.cacheFunctionResult(cacheKey, func.name, messageId, messageText, { data: result.data });
        } else {
          debugLogger.log('Not caching result: data is missing, not an object, or not renderable');
        }

        // Show result modal (with proper error handling)
        try {
          // If success=false, show empty table editor instead of actual data
          let dataToShow = result.data;
          if (result.data && typeof result.data === 'object' && result.data.success === false) {
            debugLogger.log('Function returned success=false, showing empty table editor');
            // Create empty table structure
            dataToShow = {
              type: 'table',
              keys: [],
              names: [],
              items: []
            };
          }

          await this.modalManager.showFunctionResultModal(
            dataToShow,
            incomingMessage,
            messageId,
            this.currentChatId!,
            func,
            {
              showWorkflowSelector: true,
              cacheKey,
              functionName: func.name,
              messageText
            }
          );
        } catch (modalError) {
          debugLogger.error('Modal error:', modalError);
          // Even if modal fails, the function executed successfully
          toast.success(contentI18n.t('functionExecuted'));
        }
      } else {
        throw new Error(result.code + ':' + (result.message || 'Function execution failed'));
      }

    } catch (error) {
      debugLogger.error('Default function error:', error);

      // Show error toast with internationalization
      const errorMessage = error instanceof Error ? error.message : contentI18n.t('unknownError');
      toast.error(`${contentI18n.t('functionFailed')}: ${errorMessage}`);

      // Reset button state on error
      const fallbackIcon = await this.iconManager.loadSVGIcon('settings');
      this.buttonManager.resetButtonState(button, originalContent || fallbackIcon, originalTitle || func.name);
    }
  }

  private async hydrateQuotedMessage(message: ChatMessage, messageElement?: HTMLElement): Promise<ChatMessage> {
    if (!message?.quotedMsgId || message.quotedMsg) {
      return message;
    }

    const quotedMsg = this.waPro ? await this.waPro.getMessageById(message.quotedMsgId, false) : null;
    if (!quotedMsg) {
      const quotedBody = messageElement ? this.messageTextExtractor.extractQuotedMentionText(messageElement) : '';
      if (quotedBody) {
        return {
          ...message,
          quotedMsg: {
            id: message.quotedMsgId,
            serialized: message.quotedMsgId,
            chatId: message.chatId || this.currentChatId || '',
            type: 'chat',
            body: quotedBody,
            timestamp: message.timestamp || Math.floor(Date.now() / 1000),
          } as ChatMessage,
        };
      }

      debugLogger.warn('[ChatMessage] quoted message not found before workflow execution', {
        messageId: message.id,
        quotedMsgId: message.quotedMsgId,
      });
      return message;
    }

    return { ...message, quotedMsg };
  }

  // Generate cache key for function results
  private generateFunctionCacheKey(functionName: string, messageId: string, messageText: string): string {
    // Create a hash of the message text to handle long messages
    //true_6586424504@c.us_3A2151484E8556834F5F_out
    // Extract 3A2151484E8556834F5F from message ID
    const msgArr = messageId.split('_');
    const textHash = msgArr[2] ?? messageId;
    return `func_${functionName}_${textHash}`;
  }

  // Cache function result using TranslationCacheService
  private async cacheFunctionResult(
    cacheKey: string,
    functionName: string,
    messageId: string,
    messageText: string,
    result: any
  ): Promise<void> {
    try {
      const chatId = this.currentChatId || '';

      await this.cacheService.cacheFunctionResult(
        cacheKey,
        functionName,
        messageId,
        messageText,
        chatId,
        result.data
      );

      debugLogger.log('Function result cached successfully:', cacheKey);
    } catch (error) {
      debugLogger.warn('Failed to cache function result:', error);
      // Don't throw error, caching failure shouldn't break the main flow
    }
  }

  /**
   * 判断工作流返回的数据是否适合写入缓存：
   * - 非表格结构（字段/文本等）沿用原有缓存逻辑；
   * - 表格结构必须以表格编辑器能解析渲染为前提（与 modal 展示用同一套校验），
   *   避免缓存无法渲染的表格导致后续每次点击都命中坏缓存而反复报错。
   */
  private isCacheableResultData(data: any): boolean {
    if (!data || typeof data !== 'object') {
      return false;
    }

    const isTableShaped =
      data.type === 'table' ||
      Array.isArray(data.keys) ||
      Array.isArray(data.names) ||
      Array.isArray(data.items);
    if (!isTableShaped) {
      return true;
    }

    return TableEditor.getInstance().parseTableData(data) !== null;
  }

  // Format structured data to readable text
  private formatResultData(data: any): string {
    if (typeof data === 'string') {
      return data;
    }

    if (!data || typeof data !== 'object') {
      return JSON.stringify(data, null, 2);
    }

    // Handle generic object formatting
    return this.formatGenericObject(data);
  }

  // Format generic object to readable text
  private formatGenericObject(obj: any): string {
    if (!obj || typeof obj !== 'object') {
      return String(obj);
    }

    let formatted = '';

    const formatValue = (key: string, value: any, indent: string = ''): string => {
      if (Array.isArray(value)) {
        if (value.length === 0) return `${indent}${key}: []\n`;
        let result = `${indent}${key}:\n`;
        value.forEach((item, index) => {
          if (typeof item === 'object') {
            result += `${indent}  ${index + 1}.\n`;
            Object.entries(item).forEach(([k, v]) => {
              result += formatValue(k, v, indent + '    ');
            });
          } else {
            result += `${indent}  - ${item}\n`;
          }
        });
        return result;
      } else if (typeof value === 'object' && value !== null) {
        let result = `${indent}${key}:\n`;
        Object.entries(value).forEach(([k, v]) => {
          result += formatValue(k, v, indent + '  ');
        });
        return result;
      } else {
        return `${indent}${key}: ${value}\n`;
      }
    };

    // Skip the 'data' wrapper if it exists
    const dataToFormat = obj.data || obj;
    Object.entries(dataToFormat).forEach(([key, value]) => {
      formatted += formatValue(key, value);
    });

    return formatted;
  }


  // Modal methods extracted to ModalManager class
  // Use this.modalManager.showFunctionResultModal() to display function results

  // Send message directly without requiring resultData
  private async sendMessage(messageContent: string, shouldQuote: boolean, messageId?: string): Promise<void> {
    try {
      debugLogger.log('Sending message:', { messageContent, shouldQuote, messageId });

      if (!this.currentChatId) {
        throw new Error('No active chat');
      }

      if (shouldQuote && messageId) {
        await this.waPro?.sendMessage(this.currentChatId, messageContent, {
          'quotedMsg': messageId
        });
      } else {
        await this.waPro?.sendMessage(this.currentChatId, messageContent);
      }

      toast.success(contentI18n.t('sendMessage') || 'Message sent successfully');
    } catch (error) {
      debugLogger.error('Error sending message:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      toast.error(`Failed to send message: ${errorMessage}`);
      throw error;
    }
  }

  // Check if data is in table format
  private isTableFormat(data: any): boolean {
    try {
      const extractedData = data?.data || data;
      if (typeof extractedData !== 'object' || extractedData === null || Array.isArray(extractedData)) {
        return false;
      }

      return extractedData.type === 'table' &&
             Array.isArray(extractedData.keys) &&
             Array.isArray(extractedData.names) &&
             Array.isArray(extractedData.items) &&
             extractedData.keys.length === extractedData.names.length &&
             extractedData.items.length > 0;
    } catch {
      return false;
    }
  }





  // NOTE: Field editing methods extracted to FieldEditor class
  // - parseResultDataToFields()
  // - createEditableFields()
  // - formatFieldsAsText()
  // - collectFieldsAsJSON()
  // Use this.fieldEditor to access these methods



  // Extract message content including media
  private async extractMessageContent(messageElement: HTMLElement, messageId: string): Promise<{
    text: string;
    attachments: Array<{ name: string; data: string; type: string }>;
  }> {
    const content = {
      text: '',
      attachments: [] as Array<{ name: string; data: string; type: string }>
    };

    // Extract text content
    content.text = this.messageTextExtractor.extractText(messageElement);

    // Extract media attachments
    const attachments = await this.mediaAttachmentExtractor.extractAttachments(messageElement);
    content.attachments.push(...attachments);

    return content;
  }
  // Load SVG icon

  private async handleTodo(
    _func: any,
    button: HTMLElement,
    messageId: string,
    messageText: string
  ): Promise<void> {
    // Show loading state
    const originalContent = button.innerHTML;
    const originalTitle = button.title;

    try {
      // Get contact id of current chat
      const contactId = this.currentChatId;
      const title = messageText?.trim() ? messageText.trim().slice(0, 500) : 'New Todo';

      const payload = {
        title,
        messageId,
        messageText,
        contactIds: contactId ? [contactId] : []
      };

      debugLogger.log('[ChatMessageObserverUI] Sending OPEN_TODO_LIST_WITH_CREATE:', payload);

      // Send message to open todoList page with auto-create modal
      postMessageToWindow({
        type: 'OPEN_TODO_LIST_WITH_CREATE',
        payload
      });

      // Success feedback
      const checkIcon = await this.iconManager.loadSVGIcon('check');
      button.innerHTML = checkIcon;
      this.iconManager.setSVGDimensions(button);
      setTimeout(() => {
        button.innerHTML = originalContent;
        button.title = originalTitle;
      }, 1200);
    } catch (error) {
      debugLogger.error('Todo creation error:', error);
      const settingsIcon = await this.iconManager.loadSVGIcon('settings');
      this.buttonManager.resetButtonState(button, settingsIcon, originalTitle || 'todo');
    }
  }




  // Position on demand. Long bubbles may leave less room than the toolbar plus
  // WhatsApp's reaction slot. In that case keep the controls next to the text
  // vertically, inside the visible chat area.
  private positionActions(container: HTMLElement, target: EventTarget | null): void {
    if (!(target instanceof Element)) return;
    const row = target.closest<HTMLElement>('[data-id], [data-message-id]');
    if (!row) return;
    const bubble = this.findInsertionPoint(row);
    const bar = bubble?.querySelector<HTMLElement>(':scope > .wa-plus-message-functions');
    if (!bubble || !bar) return;
    const bounds = container.getBoundingClientRect();
    const left = Math.max(0, bounds.left) + 4;
    const right = Math.min(window.innerWidth, bounds.right) - 4;
    const box = bubble.getBoundingClientRect();
    bar.style.maxWidth = `${Math.max(36, right - left)}px`;
    const width = bar.offsetWidth;
    const height = bar.offsetHeight;
    const outgoing = bar.dataset.side === 'out';
    const side = outgoing ? box.left - 44 - width : box.right + 44;
    const fits = side >= left && side + width <= right;
    const x = fits ? side : Math.max(left, Math.min(right - width, outgoing ? box.right - width : box.left));
    const top = Math.max(0, bounds.top) + 2;
    const bottom = Math.min(window.innerHeight, bounds.bottom) - height - 2;
    const y = fits ? box.top : box.top - height >= top ? box.top - height : box.bottom;
    // A clipped row can cut off even a correctly placed bar. Escape its
    // overflow without changing the host's clipping or native reaction area.
    let clipped = false;
    for (let node: HTMLElement | null = bubble; node && node !== container; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        clipped = true;
        break;
      }
    }
    bar.style.position = clipped ? 'fixed' : 'absolute';
    // Read the origin of the actual containing block, including static bubbles.
    bar.style.inset = '0 auto auto 0';
    const origin = bar.getBoundingClientRect();
    bar.style.left = `${x - origin.left}px`;
    bar.style.top = `${Math.max(top, Math.min(y, bottom)) - origin.top}px`;
  }

  public initializeChatMessageObserver(): void {
    try {
      this.disconnect();
      ensureWAProUI();
      const chatContainer = document.querySelector<HTMLElement>('#main [data-testid="conversation-panel-messages"]')
        || getChatContainer() || document.querySelector<HTMLElement>('#main .copyable-area');
      if (!chatContainer) {
        // Only watch for a mount until the conversation exists. Never poll or
        // run a full message scan on unrelated body mutations.
        const pending = new MutationObserver(() => {
          if (pending === this.chatObserver && document.querySelector('#main .copyable-area, #main [data-testid="conversation-panel-messages"]')) {
            this.initializeChatMessageObserver();
          }
        });
        this.chatObserver = pending;
        pending.observe(document.body, { childList: true, subtree: true });
        return;
      }
      this.observedRoot = chatContainer;
      this.listenerAbort = new AbortController();
      const options = { signal: this.listenerAbort.signal };
      const position = (event: Event) => {
        if (event.target instanceof Element && !isWAPlusMessageFunctionElement(event.target) && event.type === 'pointerover') {
          const row = findMessageLikeAncestor(event.target);
          if (row && !messageHasFunctionButtons(row) && PermissionService.getInstance().has('messageFunctions')) {
            this.pendingMessageCandidates.add(row);
            void this.queueMessageFunctionsUpdate(chatContainer);
          }
        }
        this.positionActions(chatContainer, event.target);
      };
      chatContainer.addEventListener('pointerover', position, options);
      chatContainer.addEventListener('focusin', position, options);
      const reposition = () => {
        const target = chatContainer.querySelector('.wa-plus-message-functions:has(:focus-visible)')
          || chatContainer.querySelector('[data-id]:hover, [data-message-id]:hover');
        if (target) this.positionActions(chatContainer, target);
      };
      window.addEventListener('resize', reposition, options);
      chatContainer.addEventListener('scroll', reposition, { ...options, passive: true, capture: true });

      debugLogger.log('Initializing chat message observer');

      // Create observer with debouncing
      const chatObserver = new MutationObserver((mutations) => {
        if (!chatContainer.isConnected) {
          this.initializeChatMessageObserver();
          return;
        }
        let shouldUpdate = false;
        const removedMessageIds = new Set<string>();

        for (const mutation of mutations) {
          if (!chatContainer.contains(mutation.target)) continue;
          if (mutation.type === 'childList') {
            if (mutation.removedNodes.length > 0) {
              const mutationTarget = mutation.target instanceof HTMLElement ? mutation.target : null;
              const targetCandidates = mutationTarget
                ? this.collectMessageCandidates(mutationTarget)
                : [];

              mutation.removedNodes.forEach((node) => {
                if (node instanceof HTMLElement) {
                  const messageId = node.getAttribute('data-id') || node.getAttribute('data-message-id');
                  if (messageId && this.processedMessages?.has(messageId)) {
                    removedMessageIds.add(messageId);
                  }
                  const childMessages = node.querySelectorAll('[data-id], [data-message-id]');
                  childMessages.forEach((child) => {
                    const childMessageId = child.getAttribute('data-id') || child.getAttribute('data-message-id');
                    if (childMessageId && this.processedMessages?.has(childMessageId)) {
                      removedMessageIds.add(childMessageId);
                    }
                  });
                }
              });

              // React commonly removes only our toolbar while retaining the message row.
              // Requeue the still-connected owner so its controls are restored after rendering settles.
              if (targetCandidates.length > 0) {
                targetCandidates.forEach((candidate) => this.pendingMessageCandidates.add(candidate));
                shouldUpdate = true;
              }
            }

            if (mutation.addedNodes.length > 0) {
              mutation.addedNodes.forEach((node) => {
                if (node instanceof HTMLElement) {
                  const candidates = this.collectMessageCandidates(node);
                  if (candidates.length > 0 || isMessageLikeElement(node)) {
                    candidates.forEach(candidate => this.pendingMessageCandidates.add(candidate));
                    shouldUpdate = true;
                  }
                }
              });
            }
          } else if (mutation.type === 'attributes' && mutation.target instanceof HTMLElement) {
            const candidates = this.collectMessageCandidates(mutation.target);
            if (candidates.length > 0 || isMessageLikeElement(mutation.target)) {
              candidates.forEach((candidate) => this.pendingMessageCandidates.add(candidate));
              shouldUpdate = true;
            }
          }
        }

        if (removedMessageIds.size > 0) {
          removedMessageIds.forEach((id) => this.unmarkMessageProcessed(id));
        }

        if (shouldUpdate) {
          this.handleObserverUpdate(chatContainer);
        }
      });

      // Set observer in service and start observing
      this.chatObserver = chatObserver;
      chatObserver.observe(chatContainer, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-id', 'data-message-id', 'data-testid'],
      });

      // The host can replace an entire pane without changing the chat ID.
      // Observe only direct child changes on the path to the chat, not other subtrees.
      for (let parent = chatContainer.parentElement; parent; parent = parent.parentElement) {
        chatObserver.observe(parent, { childList: true });
      }

      // Initial update
      this.initialUpdateTimer = setTimeout(async () => {
        this.initialUpdateTimer = null;
        await this.queueMessageFunctionsUpdate(chatContainer);
        if (this.chatObserver !== chatObserver) return;
        this.scheduleSettledMessageFunctionRefresh(chatContainer);
        if (this.isFirstOpenChat) {
          scrollChatToBottom(chatContainer);
          this.isFirstOpenChat = false;
          return
        }
      }, 500);

    } catch (error) {
      debugLogger.error('Error initializing chat message observer:', error);
    }
  }

  private handleObserverUpdate(chatContainer: HTMLElement): void {
    // Clear existing debounce timer
    const currentTimer = this.debounceTimer;
    if (currentTimer) {
      clearTimeout(currentTimer);
    }

    // Set new debounce timer
    const newTimer = setTimeout(() => {
      void this.queueMessageFunctionsUpdate(chatContainer);
      this.scheduleSettledMessageFunctionRefresh(chatContainer);
    }, 300);
    this.debounceTimer = newTimer;
  }

  private scheduleSettledMessageFunctionRefresh(chatContainer: HTMLElement): void {
    this.clearRefreshRetryTimers();
    const retryDelays = [600, 1400, 2600];
    this.refreshRetryTimers = retryDelays.map(delay => setTimeout(() => {
      void this.queueMessageFunctionsUpdate(chatContainer);
    }, delay));
  }

  private clearRefreshRetryTimers(): void {
    this.refreshRetryTimers.forEach(timer => clearTimeout(timer));
    this.refreshRetryTimers = [];
  }

  // Disconnect the observer
  public disconnect(): void {
    this.listenerAbort?.abort();
    this.listenerAbort = undefined;
    if (this.chatObserver) {
      this.chatObserver.disconnect();
      this.chatObserver = undefined;
    }
    this.observedRoot?.querySelectorAll('.wa-plus-message-functions').forEach((bar) => bar.remove());
    this.observedRoot = undefined;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.initialUpdateTimer) {
      clearTimeout(this.initialUpdateTimer);
      this.initialUpdateTimer = null;
    }
    this.clearRefreshRetryTimers();
    this.pendingMessageCandidates.clear();
    this.hasPendingMessageFunctionUpdate = false;
    this.pendingMessageFunctionContainer = null;
  }

  // Check if observer is active
  public isObserving(): boolean {
    return !!this.chatObserver && (!this.observedRoot || this.observedRoot.isConnected);
  }
}
