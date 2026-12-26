import { Constants } from '../../src/constants/Contants';
import { debugLogger } from '../utils/debug';
import { DbKnowledgeEntry, DbTimeBasedReply, KnowledgeData, WorkflowContext, ChatMessage } from '../../src/types/whatsapp';
import { Singleton } from '../utils/Singleton';
import { ApiProxyService } from './ApiProxyService';
import { TranslateService } from './TranslateService';
import { isPanelCovered } from './panelCover';
import { iframeWorkflowService } from './iframeWorkflowService';

// export interface KnowledgeEntry {
//   title: string;
//   answer: string;
// }

// export interface TimeBasedReply {
//   enabled: boolean;
//   daysOfWeek: number[]; // 0=Sunday, 1=Monday, etc.
//   startTime: string; // Format: "HH:MM"
//   endTime: string; // Format: "HH:MM"
//   message: string;
// }

export interface AutoReplyResult {
  shouldReply: boolean;
  message?: string;
  isTimeBasedReply: boolean;
}

export interface AIAssistantFallbackKnowledge {
  source: 'timeBased' | 'autoReply' | null;
  message: string;
  knowledgeData: KnowledgeData | null;
}

/**
 * Conversation context state types
 */
export enum ContextState {
  ROOT_MENU = 'ROOT_MENU',           // At the main knowledge list menu
  KNOWLEDGE_ENTRY = 'KNOWLEDGE_ENTRY', // Inside a specific knowledge entry (text answer)
  WORKFLOW_ACTIVE = 'WORKFLOW_ACTIVE'  // Inside a workflow conversation
}

/**
 * Conversation context for each chat
 */
export interface ConversationContext {
  state: ContextState;
  language: string;
  currentKnowledgeIndex?: number;     // Index of selected knowledge entry
  currentKnowledgeEntry?: DbKnowledgeEntry; // The actual knowledge entry
  workflowId?: string;                // ID of the active workflow
  workflowMessages?: Array<{          // Message history within workflow
    role: 'user' | 'assistant';
    content: string;
    timestamp: number;
  }>;
  lastActivityTime: number;           // For timeout detection
  translatedKnowledge?: KnowledgeData; // Cached translated knowledge
}

export class AutoReplyService extends Singleton<AutoReplyService> {
  private translateService: TranslateService;

  // Cache for default and time-based knowledge
  private defaultKnowledge: KnowledgeData | null = null;

  private enabled: boolean = false;

  private WAPro: any;

  // MainUI reference for status updates
  private mainUI: any = null;

  // Debounce settings
  private replyCache: Map<string, number> = new Map(); // chatId -> lastReplyTimestamp
  private REPLY_COOLDOWN = 2 * 1000; // 2 seconds cooldown between auto replies
  private MAX_REPLY_CACHE_SIZE = 500;

  // Conversation context management
  private conversationContexts: Map<string, ConversationContext> = new Map(); // chatId -> context
  private CONTEXT_TIMEOUT = 5 * 60 * 1000; // 5 minutes timeout for inactive contexts
  private MAX_CONTEXTS = 100;

  // Exit commands (support multiple languages)
  private EXIT_COMMANDS = ['exit', 'quit', 'back', '返回', '退出', '退出对话', 'cancel', '取消', '0'];

  // Time-based state check interval
  private timeBasedCheckInterval: NodeJS.Timeout | null = null;

  constructor() {
    super();
    this.translateService = TranslateService.getInstance();
    this.startTimeBasedStateMonitoring();
  }

  /**
   * Start monitoring time-based state changes
   * Checks every minute if time-based rules have changed
   */
  private startTimeBasedStateMonitoring(): void {
    // Check immediately
    this.updateMainUITimeBasedState();

    // Check every minute (60000ms)
    this.timeBasedCheckInterval = setInterval(() => {
      this.cleanupExpiredContexts();
      this.trimReplyCache();
      this.updateMainUITimeBasedState();
    }, 60000);

    debugLogger.log('AutoReplyService: Started time-based state monitoring');
  }

  /**
   * Stop monitoring time-based state changes
   */
  public stopTimeBasedStateMonitoring(): void {
    if (this.timeBasedCheckInterval) {
      clearInterval(this.timeBasedCheckInterval);
      this.timeBasedCheckInterval = null;
      debugLogger.log('AutoReplyService: Stopped time-based state monitoring');
    }
  }

  public setEnabled(enabled: boolean): void {
    debugLogger.log('AutoReplyService: Setting enabled to', enabled);
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setWAPro(WAPro: any): void {
    this.WAPro = WAPro;
    this.translateService.setWAPro(WAPro);
  }

  public setMainUI(mainUI: any): void {
    this.mainUI = mainUI;
    debugLogger.log('AutoReplyService: MainUI reference set');
  }

  /**
   * Set custom cooldown time
   * @param milliseconds - Cooldown time in milliseconds
   */
  public setCooldown(milliseconds: number): void {
    this.REPLY_COOLDOWN = milliseconds;
    debugLogger.log(`AutoReplyService: Cooldown set to ${milliseconds}ms`);
  }

  /**
   * Get current cooldown time
   */
  public getCooldown(): number {
    return this.REPLY_COOLDOWN;
  }

  /**
   * Clear reply cache for a specific chat
   */
  public clearChatCache(chatId: string): void {
    this.replyCache.delete(chatId);
    debugLogger.log(`AutoReplyService: Cleared cache for chat ${chatId}`);
  }

  /**
   * Clear all reply cache
   */
  public clearAllCache(): void {
    this.replyCache.clear();
    debugLogger.log('AutoReplyService: Cleared all reply cache');
  }

  /**
   * Get or create conversation context for a chat
   */
  private getOrCreateContext(chatId: string, language: string): ConversationContext {
    let context = this.conversationContexts.get(chatId);

    // Check if context exists and is not expired
    if (context) {
      const now = Date.now();
      if (now - context.lastActivityTime > this.CONTEXT_TIMEOUT) {
        debugLogger.log(`AutoReplyService: Context expired for chat ${chatId}, resetting`);
        context = undefined;
      }
    }

    // Create new context if needed
    if (!context) {
      context = {
        state: ContextState.ROOT_MENU,
        language: language,
        lastActivityTime: Date.now(),
        workflowMessages: []
      };
      this.conversationContexts.set(chatId, context);
      this.trimConversationContexts();
      debugLogger.log(`AutoReplyService: Created new context for chat ${chatId}`);
    } else {
      // Update activity time
      context.lastActivityTime = Date.now();
      context.language = language; // Update language if changed
    }

    return context;
  }

  /**
   * Reset conversation context to root menu
   */
  private resetContext(chatId: string, language: string): void {
    const context: ConversationContext = {
      state: ContextState.ROOT_MENU,
      language: language,
      lastActivityTime: Date.now(),
      workflowMessages: []
    };
    this.conversationContexts.set(chatId, context);
    this.trimConversationContexts();
    debugLogger.log(`AutoReplyService: Reset context for chat ${chatId}`);
  }

  private cleanupExpiredContexts(): void {
    const now = Date.now();
    for (const [chatId, context] of this.conversationContexts.entries()) {
      if (now - context.lastActivityTime > this.CONTEXT_TIMEOUT) {
        this.conversationContexts.delete(chatId);
      }
    }
  }

  private trimConversationContexts(): void {
    this.cleanupExpiredContexts();
    while (this.conversationContexts.size > this.MAX_CONTEXTS) {
      let oldestChatId: string | undefined;
      let oldestActivity = Number.POSITIVE_INFINITY;
      for (const [chatId, context] of this.conversationContexts.entries()) {
        if (context.lastActivityTime < oldestActivity) {
          oldestActivity = context.lastActivityTime;
          oldestChatId = chatId;
        }
      }
      if (!oldestChatId) break;
      this.conversationContexts.delete(oldestChatId);
    }
  }

  private setReplyCache(chatId: string, timestamp: number): void {
    if (this.replyCache.has(chatId)) {
      this.replyCache.delete(chatId);
    }
    this.replyCache.set(chatId, timestamp);
    this.trimReplyCache();
  }

  private trimReplyCache(): void {
    while (this.replyCache.size > this.MAX_REPLY_CACHE_SIZE) {
      const oldestChatId = this.replyCache.keys().next().value as string | undefined;
      if (!oldestChatId) break;
      this.replyCache.delete(oldestChatId);
    }
  }

  /**
   * Clear context for a specific chat
   */
  public clearChatContext(chatId: string): void {
    this.conversationContexts.delete(chatId);
    debugLogger.log(`AutoReplyService: Cleared context for chat ${chatId}`);
  }

  /** Ends every conversation. A menu or a flow that was open does not go on with the next message. */
  public clearAllContexts(): void {
    this.conversationContexts.clear();
  }

  /**
   * Check if message is an exit command
   */
  private isExitCommand(message: string): boolean {
    const normalized = message.trim().toLowerCase();
    return this.EXIT_COMMANDS.some(cmd => cmd.toLowerCase() === normalized);
  }

  /**
   * Get exit instructions based on language
   */
  private getExitInstructions(language: string): string {
    const instructions: Record<string, string> = {
      'zh': '💡 输入 "0" 或 "返回" 可返回主菜单',
      'zh-CN': '💡 输入 "0" 或 "返回" 可返回主菜单',
      'zh-TW': '💡 輸入 "0" 或 "返回" 可返回主選單',
      'en': '💡 Type "0" or "back" to return to main menu'
    };
    return instructions[language] || instructions['en'];
  }

  /**
   * Update MainUI with current time-based reply state
   */
  private updateMainUITimeBasedState(): void {
    if (!this.mainUI) return;
    if (!this.mainUI.getAutoReplyEnabled()) return;
    const activeRule = this.getCurrentActiveTimeBasedRule(this.defaultKnowledge?.timeBasedReplies || []);
    debugLogger.log('AutoReplyService: Updating MainUI time-based state', activeRule);
    this.mainUI.updateTimeBasedReplyState(activeRule);
  }

  /**
   * Save knowledge data
   * Separates default and time-based knowledge
   */
  public saveKnowledge(knowledge: Partial<KnowledgeData>): void {
    const existingKnowledge = this.defaultKnowledge;

    // Save default knowledge (autoReplyMessage + knowledgeEntries)
    this.defaultKnowledge = {
      autoReplyMessage: knowledge.autoReplyMessage ?? existingKnowledge?.autoReplyMessage ?? '',
      knowledgeEntries: knowledge.knowledgeEntries ?? existingKnowledge?.knowledgeEntries ?? [],
      timeBasedReplies: knowledge.timeBasedReplies ?? existingKnowledge?.timeBasedReplies ?? [],
      knowledgeReplyMessage: knowledge.knowledgeReplyMessage || existingKnowledge?.knowledgeReplyMessage || Constants.KNOWLEDGE_REPLY_MESSAGE,
      callAutoReplySettings: knowledge.callAutoReplySettings ?? existingKnowledge?.callAutoReplySettings,
    };

    debugLogger.log('AutoReplyService: Knowledge saved', {
      defaultKnowledge: this.defaultKnowledge,
    });

    // Update MainUI with current time-based state
    this.updateMainUITimeBasedState();
  }

  /**
   * Get current active time-based rule
   */
  private getCurrentActiveTimeBasedRule(timeBasedReplies: DbTimeBasedReply[]): DbTimeBasedReply | null {
    if (!timeBasedReplies?.length) {
      return null;
    }

    const now = new Date();
    const currentDay = now.getDay(); // 0 = Sunday, 1 = Monday, etc.
    const currentTime = now.getHours() * 100 + now.getMinutes(); // Format: HHMM

    const parseTime = (timeStr: string) => {
      const [hours, minutes] = timeStr.split(':').map(Number);
      return hours * 100 + minutes;
    };

    return timeBasedReplies.find((rule) => {
      // Skip disabled rules
      if (!rule.enabled) return false;

      // Check if current day is in rule's days of week
      if (!rule.daysOfWeek?.includes(currentDay)) return false;

      const startTime = parseTime(rule.startTime);
      const endTime = parseTime(rule.endTime);

      // Handle cases where end time is next day (e.g., 22:00 - 06:00)
      if (endTime < startTime) {
        // Rule spans midnight
        return currentTime >= startTime || currentTime <= endTime;
      } else {
        // Normal case
        return currentTime >= startTime && currentTime <= endTime;
      }
    }) || null;
  }

  /**
   * Check if there is an active time-based rule
   */
  public hasActiveTimeBasedRule(): boolean {
    return this.getCurrentActiveTimeBasedRule(this.defaultKnowledge?.timeBasedReplies || []) !== null;
  }

  /**
   * Get the current active time-based rule (for UI display)
   */
  public getActiveTimeBasedRule(): DbTimeBasedReply | null {
    return this.getCurrentActiveTimeBasedRule(this.defaultKnowledge?.timeBasedReplies || []);
  }

  /**
   * Get the configured auto-reply message as AI Assistant fallback knowledge.
   * Time-based rules have priority over the global auto-reply message.
   */
  public async getAIAssistantFallbackKnowledge(chatId: string, userLanguage: string): Promise<AIAssistantFallbackKnowledge> {
    if (!this.defaultKnowledge) {
      return {
        source: null,
        message: '',
        knowledgeData: null,
      };
    }

    const context = this.getOrCreateContext(chatId, userLanguage);
    const knowledgeData = await this.getKnowledgeData(userLanguage, context);
    const activeTimeBasedRule = this.getCurrentActiveTimeBasedRule(knowledgeData?.timeBasedReplies || []);

    if (activeTimeBasedRule?.message?.trim()) {
      return {
        source: 'timeBased',
        message: activeTimeBasedRule.message.trim(),
        knowledgeData,
      };
    }

    if (knowledgeData?.autoReplyMessage?.trim()) {
      return {
        source: 'autoReply',
        message: knowledgeData.autoReplyMessage.trim(),
        knowledgeData,
      };
    }

    return {
      source: null,
      message: '',
      knowledgeData,
    };
  }

  public getCallAutoReplySettings(): KnowledgeData['callAutoReplySettings'] {
    return this.defaultKnowledge?.callAutoReplySettings;
  }

  /**
   * Build knowledge list string
   */
  private buildKnowledgeList(knowledgeEntries: DbKnowledgeEntry[]): string {
    return knowledgeEntries
      .map((entry, index) => `[${index + 1}] ${entry.title}`)
      .join('\n');
  }

  /**
   * Build complete message with knowledge list
   */
  private buildKnowledgeListMessage(
    template: string,
    knowledgeEntries: DbKnowledgeEntry[],
    knowledgeReplyMessage?: string
  ): string {
    let knowledgeList = this.buildKnowledgeList(knowledgeEntries);
    if (knowledgeReplyMessage) {
      knowledgeList = '\n' + knowledgeReplyMessage + '\n' + knowledgeList;
    }
    return `${template.replace('{KNOWLEDGE}', knowledgeList)}`;
  }

  /**
   * Execute workflow and handle response
   */
  private async executeWorkflow(
    workflowId: string,
    messageId: string,
    messageBody: string,
    chatId: string,
    context: ConversationContext
  ): Promise<string | null> {
    debugLogger.log('AutoReplyService: Executing workflow', { workflowId, messageBody, chatId });

    // Create ChatMessage from parameters
    const incomingMessage: ChatMessage = {
      id: messageId,
      serialized: '', // Empty string for workflow context
      type: 'chat', // Default message type
      body: messageBody,
      timestamp: Date.now(),
      fromMe: false
    };

    // Convert workflowMessages to ChatMessage[] format
    const contextChatMessages: ChatMessage[] = context.workflowMessages?.map(msg => ({
      id: `${msg.timestamp}`,
      serialized: '', // Empty string for workflow context
      type: 'chat', // Default message type
      body: msg.content,
      timestamp: msg.timestamp,
      fromMe: msg.role === 'assistant'
    })) || [];

    // Prepare workflow context
    const workflowContext: WorkflowContext = {
      incomingMessage,
      chatId,
      contextMessages: contextChatMessages,
      automatic: true,
    };

    // Execute workflow via iframe workflow service
    const result = await iframeWorkflowService.executeWorkflowViaIframe(workflowId, workflowContext);

    debugLogger.log('AutoReplyService: Workflow execution result', result?.code);

    if (result.code === 0 && result.data) {
      const workflowResponse = result.data;

      // Only the field `reply` of the answer goes to the customer. Anything else stays inside.
      const reply = typeof workflowResponse === 'object' ? workflowResponse.reply : null;
      const replyMessage: string | null = typeof reply === 'string' && reply.trim() ? reply : null;

      // Add messages to workflow context
      if (replyMessage) {
        context.workflowMessages = context.workflowMessages || [];
        context.workflowMessages.push({
          role: 'user',
          content: messageBody,
          timestamp: Date.now()
        });
        context.workflowMessages.push({
          role: 'assistant',
          content: replyMessage,
          timestamp: Date.now()
        });

        // Limit context messages to last 10 exchanges (20 messages)
        if (context.workflowMessages.length > 20) {
          context.workflowMessages = context.workflowMessages.slice(-20);
        }
      }

      return replyMessage;
    } else {
      throw new Error(result.message || 'Workflow execution failed');
    }
  }

  /**
   * Check if reply is allowed (debounce check)
   */
  private canReply(chatId: string): boolean {
    const lastReplyTime = this.replyCache.get(chatId);
    const now = Date.now();

    if (lastReplyTime && now - lastReplyTime < this.REPLY_COOLDOWN) {
      const remainingTime = Math.ceil((this.REPLY_COOLDOWN - (now - lastReplyTime)) / 1000);
      debugLogger.log(`AutoReplyService: Cooldown active for chat ${chatId}, ${remainingTime}s remaining`);
      return false;
    }

    return true;
  }

  /**
   * Update reply cache with current timestamp
   */
  private updateReplyCache(chatId: string): void {
    this.setReplyCache(chatId, Date.now());
    debugLogger.log(`AutoReplyService: Updated reply cache for chat ${chatId}`);
  }

  /**
   * Process auto-reply request with context management
   *
   * @param messageBody - The message text from user
   * @param chatId - The chat ID
   * @param userLanguage - The user's preferred language (from contact data)
   */
  public async processAutoReply(
    messageId: string,
    messageBody: string,
    chatId: string,
    userLanguage: string = 'en'
  ): Promise<void> {
    try {
      if (!this.enabled) {
        debugLogger.log('AutoReplyService: Auto-reply is disabled');
        return;
      }
      debugLogger.log('AutoReplyService: Auto-reply is enabled');

      // Debounce check
      if (!this.canReply(chatId)) {
        debugLogger.log('AutoReplyService: Skipping reply due to cooldown');
        return;
      }

      this.updateReplyCache(chatId);

      // Get or create conversation context
      const context = this.getOrCreateContext(chatId, userLanguage);
      debugLogger.log('AutoReplyService: Current context state:', context.state);

      // Check for exit command
      if (this.isExitCommand(messageBody)) {
        debugLogger.log('AutoReplyService: Exit command detected, resetting context');
        this.resetContext(chatId, userLanguage);

        // Show main menu after exit
        const knowledgeData = await this.getKnowledgeData(userLanguage, context);
        const menuMessage = this.buildMainMenu(knowledgeData);
        await this.sendAutoReply(chatId, menuMessage);
        return;
      }

      // Get knowledge data (with translation if needed)
      const knowledgeData = await this.getKnowledgeData(userLanguage, context);

      // Handle based on current context state
      switch (context.state) {
        case ContextState.ROOT_MENU:
          await this.handleRootMenuState(messageId, messageBody, chatId, context, knowledgeData);
          break;

        case ContextState.KNOWLEDGE_ENTRY:
          await this.handleKnowledgeEntryState(messageId, messageBody, chatId, context, knowledgeData);
          break;

        case ContextState.WORKFLOW_ACTIVE:
          await this.handleWorkflowActiveState(messageId, messageBody, chatId, context);
          break;

        default:
          debugLogger.error('AutoReplyService: Unknown context state', context.state);
          this.resetContext(chatId, userLanguage);
          break;
      }

    } catch (error) {
      debugLogger.error('AutoReplyService: Error processing auto-reply', error);
    }
  }

  /**
   * Get knowledge data with translation if needed
   */
  private async getKnowledgeData(
    userLanguage: string,
    context: ConversationContext
  ): Promise<KnowledgeData> {
    // Check if we have cached translated knowledge
    if (context.translatedKnowledge && context.language === userLanguage) {
      return context.translatedKnowledge;
    }

    let knowledgeData = this.defaultKnowledge;

    if (userLanguage !== 'en') {
      debugLogger.log('AutoReplyService: Translating knowledge for language:', userLanguage);
      const translatedResponse = await ApiProxyService.getInstance().sendToIframe({
        type: 'TRANSLATED_KNOWLEDGE',
        payload: {
          language: userLanguage,
        },
      });
      debugLogger.log('AutoReplyService: Translated knowledge response:', translatedResponse);

      if (translatedResponse?.payload?.translatedKnowledge) {
        knowledgeData = translatedResponse?.payload?.translatedKnowledge;
        context.translatedKnowledge = knowledgeData || this.defaultKnowledge!; // Cache it
      }
    }

    return knowledgeData || this.defaultKnowledge!;
  }

  /**
   * Build main menu message
   */
  private buildMainMenu(knowledgeData: KnowledgeData): string {
    let replyMessage = knowledgeData?.autoReplyMessage;

    // Check for time-based auto-reply
    const timeBasedReply = knowledgeData?.timeBasedReplies || [];
    const activeTimeBasedRule = this.getCurrentActiveTimeBasedRule(timeBasedReply);

    if (activeTimeBasedRule) {
      replyMessage = activeTimeBasedRule.message;
    }

    if (!replyMessage) {
      replyMessage = 'Welcome! Please select an option:';
    }

    if (!replyMessage.includes('{KNOWLEDGE}')) {
      replyMessage = replyMessage + '\n\n{KNOWLEDGE}';
    }

    const knowledgeEntries = knowledgeData?.knowledgeEntries ?? [];

    if (knowledgeEntries.length > 0) {
      replyMessage = this.buildKnowledgeListMessage(
        replyMessage,
        knowledgeEntries,
        knowledgeData?.knowledgeReplyMessage
      );
    } else {
      replyMessage = replyMessage.replace('{KNOWLEDGE}', '');
    }

    return replyMessage;
  }

  /**
   * Handle ROOT_MENU state - user is at main menu
   */
  private async handleRootMenuState(
    messageId: string,
    messageBody: string,
    chatId: string,
    context: ConversationContext,
    knowledgeData: KnowledgeData
  ): Promise<void> {
    // Check if messageBody is a number (selecting a knowledge entry)
    if (!isNaN(Number(messageBody))) {
      const index = Number(messageBody);
      const knowledgeEntries = knowledgeData?.knowledgeEntries ?? [];

      if (index > 0 && index <= knowledgeEntries.length) {
        const entry = knowledgeEntries[index - 1];

        // Check if this is a workflow or text answer
        if (entry.answerType === 'workflow' && entry.workflowId) {
          debugLogger.log('AutoReplyService: Starting workflow', entry.workflowId);

          // Update context to workflow active state
          context.state = ContextState.WORKFLOW_ACTIVE;
          context.currentKnowledgeIndex = index;
          context.currentKnowledgeEntry = entry;
          context.workflowId = entry.workflowId;
          context.workflowMessages = [];

          // Execute workflow with initial message
          const workflowReply = await this.executeWorkflow(
            entry.workflowId,
            messageId,
            messageBody,
            chatId,
            context
          );

          if (workflowReply) {
            const messageWithExit = `${workflowReply}\n\n${this.getExitInstructions(context.language)}`;
            await this.sendAutoReply(chatId, messageWithExit);
          }
        } else {
          // Text answer - just send it
          debugLogger.log('AutoReplyService: Sending text answer for entry', index);
          const messageWithExit = `${entry.answer}\n\n${this.getExitInstructions(context.language)}`;
          await this.sendAutoReply(chatId, messageWithExit);

          // Stay in ROOT_MENU state for text answers
          // Or you can change to KNOWLEDGE_ENTRY state if you want to handle follow-up questions
        }
        return;
      }
    }

    // Invalid input, show menu again
    const menuMessage = this.buildMainMenu(knowledgeData);
    await this.sendAutoReply(chatId, menuMessage);
  }

  /**
   * Handle KNOWLEDGE_ENTRY state - user is inside a knowledge entry
   * (This state is for future enhancements - currently not used)
   */
  private async handleKnowledgeEntryState(
    _messageId: string,
    _messageBody: string,
    chatId: string,
    context: ConversationContext,
    knowledgeData: KnowledgeData
  ): Promise<void> {
    // For now, just return to menu
    const menuMessage = this.buildMainMenu(knowledgeData);
    await this.sendAutoReply(chatId, menuMessage);
    context.state = ContextState.ROOT_MENU;
  }

  /**
   * Handle WORKFLOW_ACTIVE state - user is in a workflow conversation
   */
  private async handleWorkflowActiveState(
    messageId: string,
    messageBody: string,
    chatId: string,
    context: ConversationContext
  ): Promise<void> {
    if (!context.workflowId) {
      debugLogger.error('AutoReplyService: No workflow ID in WORKFLOW_ACTIVE state');
      this.resetContext(chatId, context.language);
      return;
    }

    // Continue workflow conversation
    const workflowReply = await this.executeWorkflow(
      context.workflowId,
      messageId,
      messageBody,
      chatId,
      context
    );

    if (workflowReply) {
      const messageWithExit = `${workflowReply}\n\n${this.getExitInstructions(context.language)}`;
      await this.sendAutoReply(chatId, messageWithExit);
    } else {
      // Workflow failed or returned null, go back to menu
      debugLogger.log('AutoReplyService: Workflow returned null, resetting context');
      this.resetContext(chatId, context.language);

      const knowledgeData = await this.getKnowledgeData(context.language, context);
      const menuMessage = this.buildMainMenu(knowledgeData);
      await this.sendAutoReply(chatId, menuMessage);
    }
  }

  /**
   * Send auto-reply message
   */
  public async sendAutoReply(chatId: string, message: string): Promise<void> {
    if (isPanelCovered()) return;
    try {
      if (!this.WAPro?.sendMessage) {
        throw new Error('WAPro sendMessage not available');
      }

      debugLogger.log('AutoReplyService: Sending auto-reply to:', chatId);
      const result = await this.WAPro.sendMessage(chatId, message);
      debugLogger.log('AutoReplyService: Auto-reply outcome', result?.outcome);
    } catch (error) {
      debugLogger.error('AutoReplyService: Failed to send auto-reply', error);
      throw error;
    } finally {
      this.replyCache.delete(chatId);
    }
  }
}
