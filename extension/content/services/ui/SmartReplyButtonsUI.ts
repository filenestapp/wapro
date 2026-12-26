import { debugLogger } from '../../utils/debug';
import { postMessageToWindow, scrollChatToBottom } from '../../utils/utils';
import { handleTranslate } from '../../handle/handleTranslate';
import { handleSmartReply } from '../../handle/handleSmaryReply';
import { Singleton } from '../../utils/Singleton';
import { CustomData, WAContact } from '../../../src/types/whatsapp';
import { toast } from '../../utils/toastUtils';
import { confirmOpenChat } from '../../utils/openChat';
import { ensureWAProThemeInjected } from '../../utils/style';
import { t as contentT } from '../i18nService';
import { AIAssistantManager } from '../smartReply/managers/AIAssistantManager';
import { ButtonManager } from '../smartReply/managers/ButtonManager';
import { ScreenshotManager } from '../smartReply/managers/ScreenshotManager';
import { QuickReplyManager } from '../smartReply/managers/QuickReplyManager';
import { IconManager } from '../smartReply/managers/IconManager';
import { PluginManager } from '../smartReply/managers/PluginManager';
import { MessageService } from '../message/MessageService';
import { isSameChatId } from '../message/autoReplyDecision.mjs';
import { mountTranslateButton } from './translateButtonPlacement';
import { ActiveChatService } from '../ActiveChatService';
import { ChatStripUI } from './ChatStripUI';

export class SmartReplyButtonsUI extends Singleton<SmartReplyButtonsUI> {
  private chatId: any;
  private customData?: CustomData;
  private waPro: any;
  private aiAssistantManager: AIAssistantManager;
  private buttonManager: ButtonManager;
  private screenshotManager: ScreenshotManager;
  private quickReplyManager: QuickReplyManager;
  private iconManager: IconManager;
  private pluginManager: PluginManager;
  private aiAssistantButtonRef?: HTMLElement;
  private unmountTranslate?: () => void;
  private buttonsActive = false;

  constructor() {
    super();
    this.chatId = '';
    this.customData = undefined;
    this.aiAssistantManager = AIAssistantManager.getInstance();
    this.buttonManager = ButtonManager.getInstance();
    this.screenshotManager = ScreenshotManager.getInstance();
    this.quickReplyManager = QuickReplyManager.getInstance();
    this.iconManager = IconManager.getInstance();
    this.pluginManager = PluginManager.getInstance();
  }

  // Get AI Assistant enabled state from AIAssistantManager
  public getAIAssistantEnabled(): boolean {
    return this.aiAssistantManager.isEnabled();
  }

  /** Toggle AI Assistant state for current chat. Null: another chat is open now, nothing was changed. */
  public async toggleAIAssistant(): Promise<boolean | null> {
    const currentState = this.getAIAssistantEnabled();
    const newState = !currentState;
    const { chatId } = this;
    const isOpen = () => this.isOpen(chatId);
    if (!await isOpen()) return null;

    // If enabling AI Assistant, check if bot info is configured
    if (newState) {
      const botInfoValid = await this.aiAssistantManager.getBotInfo();
      if (!botInfoValid) {
        if (!await isOpen()) return null;
        // Bot info is not configured, directly open settings drawer
        debugLogger.log('[AI Assistant] Bot info not configured, redirecting to settings');

        // Open settings drawer
        postMessageToWindow({
          type: 'OPEN_SETTINGS',
          payload: {}
        });

        // Revert checkbox state since we're not enabling
        return false;
      }
    }

    // Toggle state in AIAssistantManager
    return await this.aiAssistantManager.toggle(isOpen);
  }

  // Get AI Assistant bot info for AI context
  public async getAIAssistantBotInfo(): Promise<any> {
    return this.aiAssistantManager.getBotInfo();
  }

  // Set AI Assistant state for current chat
  public setAIAssistantEnabled(enabled: boolean): void {
    this.aiAssistantManager.setEnabled(enabled);
  }

  public getCurrentChatId(): string {
    return this.chatId || '';
  }

  /** The buttons can still belong to the chat before: its data comes from the panel, later or never. Tells the user if so. */
  private async isOpen(chatId: string): Promise<boolean> {
    if (!await confirmOpenChat(this.waPro, chatId)) return false;
    if (this.isCurrentChat(chatId)) return true;
    toast.warning(contentT('chatJustChanged'));
    return false;
  }

  public isCurrentChat(chatId?: string): boolean {
    return isSameChatId(this.chatId, chatId || '');
  }

  // Start AI Assistant waiting animation (delegated to AIAssistantManager)
  public startAIAssistantAnimation(chatId?: string): void {
    if (!this.aiAssistantButtonRef) return;
    this.aiAssistantManager.startAnimation(this.aiAssistantButtonRef, chatId);
  }

  // Stop AI Assistant waiting animation (delegated to AIAssistantManager)
  public stopAIAssistantAnimation(clearInput: boolean = true, chatId?: string): void {
    this.aiAssistantManager.stopAnimation(clearInput, chatId);
  }

  // Get AbortSignal for current AI Assistant request (delegated to AIAssistantManager)
  public getAIAssistantAbortSignal(): AbortSignal | undefined {
    return this.aiAssistantManager.getAbortSignal();
  }

  public setChatId(waPro: any, chatId?: any, customData?: CustomData, contactInfo?: WAContact): void {
    this.chatId = chatId;
    this.customData = customData;
    this.waPro = waPro;

    // Initialize AIAssistantManager with context
    this.aiAssistantManager.initialize(
      customData || {} as CustomData,
      chatId || '',
      waPro
    );

    // Initialize ButtonManager with context
    this.buttonManager.initialize(waPro, chatId || '', customData, contactInfo);

    this.refreshTranslateButton();

    // Initialize ScreenshotManager with context
    this.screenshotManager.initialize(waPro, chatId || '');

    // Initialize QuickReplyManager with context
    this.quickReplyManager.initialize(waPro);

    // Initialize PluginManager with context
    this.pluginManager.initialize(chatId || '');

    // Clear all contact tags and plugins first
    this.clearAllContactTags();
    this.pluginManager.clearAllPlugins();

    // Display plugins for current chat (async)
    this.pluginManager.displayPluginsInChat().catch(error => {
      debugLogger.error('[Plugins] Error in displayPluginsInChat:', error);
    });

    // Update AI Assistant checkbox state if button already exists
    if (this.aiAssistantButtonRef) {
      const checkbox = this.aiAssistantButtonRef.querySelector('#ai-assistant-checkbox') as HTMLInputElement;
      if (checkbox) {
        const isEnabled = this.aiAssistantManager.isEnabled();
        this.setAIAssistantCheckboxState(checkbox, isEnabled);
        debugLogger.log('[SmartReplyButtonsUI] Updated AI Assistant checkbox on setChatId:', isEnabled);
      }
    }
  }

  private refreshTranslateButton(): void {
    this.unmountTranslate?.();
    this.unmountTranslate = undefined;
    if (!this.buttonsActive || !this.chatId || !this.buttonManager.getConfig().showTranslateBtn) return;

    // ActiveChatService changes the active ID before its delayed UI activation.
    // Do not carry the previous chat's controls into a newly mounted footer.
    const activeChat = ActiveChatService.getInstance();
    const activeId = activeChat.getCurrentActiveChatId();
    if (activeId && !this.isCurrentChat(activeId)) return;
    const isCurrent = () => activeChat.getCurrentActiveChatId() === activeId;
    const group = this.buttonManager.createTranslateButton((btn, targetLanguage) => {
      handleTranslate(this.waPro, btn, this.chatId, targetLanguage);
    }, isCurrent);
    this.unmountTranslate = mountTranslateButton(group, isCurrent);
  }

  // Insert smart reply buttons into chat input area
  public insertSmartReplyButtons(): void {
    try {
      // Ensure shared theme/styles are present
      ensureWAProThemeInjected();
      if (!this.buttonsActive) {
        this.buttonsActive = true;
        this.refreshTranslateButton();
      }
      // Find the footer element that contains the input area
      const footer = (document.querySelector('#main') || document).querySelector('footer');
      if (!footer) {
        debugLogger.log('Chat footer not found');
        return;
      }

      // Check if buttons already exist
      if (footer.querySelector('.wa-plus-smart-buttons')) {
        debugLogger.log('Smart reply buttons already exist');
        // Update AI Assistant button checkbox state when switching chats
        const aiCheckbox = document.getElementById('ai-assistant-checkbox') as HTMLInputElement;
        if (aiCheckbox) {
          const isEnabled = this.aiAssistantManager.isEnabled();
          this.setAIAssistantCheckboxState(aiCheckbox, isEnabled);
          debugLogger.log('[SmartReplyButtonsUI] Updated AI Assistant checkbox state:', isEnabled);
        }
        return;
      }

      // Insert buttons using ButtonManager (excluding translate)
      this.buttonManager.insertButtons(footer, {
        onSmartReply: (btn) => {
          handleSmartReply(this.waPro, btn, this.chatId);
        },
        onQuickReply: (btn) => {
          this.quickReplyManager.showQuickReplyPopup(btn);
        },
        onAIAnalysis: () => {
          // Handled by createAIAnalysisButton logic in ButtonManager
        },
        onSettings: () => {
          // Handled by createSettingsButton logic in ButtonManager
        }
      });

      // AI draft goes right after quick replies.
      const aiAssistantBtn = this.createAIAssistantButton();
      const leftContainer = footer.querySelector('.wa-plus-left-buttons');
      if (leftContainer && aiAssistantBtn) {
        const quickReplyBtn = leftContainer.querySelector('[data-wa-plus-button="quick-reply"]');
        if (quickReplyBtn) {
          quickReplyBtn.insertAdjacentElement('afterend', aiAssistantBtn);
        } else {
          leftContainer.insertBefore(aiAssistantBtn, leftContainer.firstChild);
        }
      }

      scrollChatToBottom();
      debugLogger.log('Smart reply buttons inserted successfully');
    } catch (error) {
      debugLogger.error('Error inserting smart reply buttons:', error);
    }
  }

  // Update buttons based on new configuration
  public updateButtons(config: {
    showSmartReplyBtn: boolean;
    showTranslateBtn: boolean;
    showScreenshotBtn: boolean;
    showQuickReplyBtn: boolean;
    showAIAnalysisBtn: boolean;
    showSettingsBtn: boolean;
  }): void {
    // Update ButtonManager configuration
    const wasVisible = this.buttonManager.getConfig().showTranslateBtn;
    this.buttonManager.updateConfig(config);
    if (wasVisible !== this.buttonManager.getConfig().showTranslateBtn) this.refreshTranslateButton();
    ChatStripUI.getInstance().setShowAIAnalysis(config.showAIAnalysisBtn !== false);
  }

  // Update UI texts when language changes
  public updateLanguageUI(): void {
    this.refreshTranslateButton();
    // Update AI Assistant button text and tooltip
    if (this.aiAssistantButtonRef) {
      const textSpan = this.aiAssistantButtonRef.querySelector('span:last-child');
      if (textSpan) {
        textSpan.textContent = contentT('toolAiDraft');
      }

      // Update tooltip
      this.aiAssistantButtonRef.title = contentT('toolAiDraftTitle');

      // Update checkbox for accessibility
      const checkbox = this.aiAssistantButtonRef.querySelector('input[type="checkbox"]') as HTMLElement;
      if (checkbox) {
        checkbox.title = contentT('toolAiAuto');
        checkbox.setAttribute('aria-label', contentT('toolAiAuto'));
      }
    }

    debugLogger.log('[SmartReplyButtonsUI] Language updated');
  }


  private createAIAssistantButton(): HTMLElement {
    const aiAssistantBtn = document.createElement('div');
    const iconUrl = chrome.runtime.getURL('assets/functions/bot.svg');
    const isEnabled = this.aiAssistantManager.isEnabled();

    // Create container for button content
    aiAssistantBtn.className = 'wa-plus-btn wa-pro-tool';
    aiAssistantBtn.setAttribute('role', 'button');
    aiAssistantBtn.setAttribute('data-wa-plus-button', 'ai-assistant');
    aiAssistantBtn.tabIndex = 0;

    // Create checkbox
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = 'ai-assistant-checkbox';
    checkbox.setAttribute('aria-label', contentT('toolAiAuto'));
    checkbox.style.cssText = `
      width: 14px;
      height: 14px;
      margin: 0;
      cursor: pointer;
      pointer-events: auto;
    `;

    // Create icon span
    const iconSpan = document.createElement('span');
    iconSpan.className = 'wa-plus-icon';
    iconSpan.setAttribute('data-icon-url', iconUrl);

    // Create text span
    const textSpan = document.createElement('span');
    textSpan.textContent = contentT('toolAiDraft');

    aiAssistantBtn.appendChild(checkbox);
    aiAssistantBtn.appendChild(iconSpan);
    aiAssistantBtn.appendChild(textSpan);

    this.iconManager.applyIconMaskAndColor(aiAssistantBtn);

    // Save button reference for animation
    this.aiAssistantButtonRef = aiAssistantBtn;
    this.setAIAssistantCheckboxState(checkbox, isEnabled);

    // Add animation keyframes using AIAssistantManager static method
    AIAssistantManager.ensureAnimationStyles();

    checkbox.onclick = async (e) => {
      e.stopPropagation();

      await this.handleAIAssistantToggle(checkbox);
    };

    checkbox.onkeydown = (e) => {
      e.stopPropagation();
    };

    aiAssistantBtn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();

      if ((e.target as HTMLElement | null)?.closest('input[type="checkbox"]')) {
        return;
      }

      await this.generateAIAssistantDraft();
    };

    aiAssistantBtn.onkeydown = async (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      await this.generateAIAssistantDraft();
    };

    // Add tooltip to show it's per-chat
    aiAssistantBtn.title = contentT('toolAiDraftTitle');
    checkbox.title = contentT('toolAiAuto');

    return aiAssistantBtn;
  }

  private async handleAIAssistantToggle(checkbox: HTMLInputElement): Promise<void> {
    // Until it is saved, the box shows what is saved.
    const showSaved = () => this.setAIAssistantCheckboxState(checkbox, this.aiAssistantManager.isEnabled());
    showSaved();
    const newState = await this.toggleAIAssistant();
    if (newState === null) {
      showSaved();
      return;
    }

    // Update checkbox state to match the result
    this.setAIAssistantCheckboxState(checkbox, newState);

    debugLogger.log('[AI Assistant] Toggled for chat', this.chatId, ':', newState);

    // Show toast notification
    if (newState) {
      toast.success(contentT('aiAssistantEnabled') || 'AI Assistant enabled for this chat');
    } else {
      toast.info(contentT('aiAssistantDisabled') || 'AI Assistant disabled for this chat');
    }
  }

  private setAIAssistantCheckboxState(checkbox: HTMLInputElement, enabled: boolean): void {
    checkbox.checked = enabled;
    checkbox.setAttribute('aria-checked', String(enabled));
    this.aiAssistantButtonRef?.setAttribute('aria-pressed', String(enabled));
  }

  private async generateAIAssistantDraft(): Promise<void> {
    if (!this.chatId) {
      toast.error(contentT('pleaseSelectChatFirst') || 'Please select a chat first');
      return;
    }
    const { chatId } = this;
    if (!await this.isOpen(chatId)) return;

    const botInfo = await this.aiAssistantManager.getBotInfo();
    const hasBotInfo = !!botInfo?.role?.trim() && !!botInfo?.workContent?.trim();
    if (!hasBotInfo) {
      debugLogger.log('[AI Assistant] Bot info not configured, redirecting to settings');
      postMessageToWindow({
        type: 'OPEN_SETTINGS',
        payload: {}
      });
      return;
    }

    if (!await this.isOpen(chatId)) return;

    const draft = await MessageService.getInstance()
      .setWAPro(this.waPro)
      .draftAIAssistantReplyForChat(chatId, this.customData);

    if (draft) {
      toast.success(contentT('aiAssistantDraftFilled') || 'AI reply filled in input box');
    } else {
      toast.error(contentT('aiAssistantDraftFailed') || 'Failed to generate AI reply');
    }
  }


  // Remove existing smart reply buttons
  public removeSmartReplyButtons(): void {
    this.buttonsActive = false;
    this.refreshTranslateButton();
    const existingButtons = document.querySelector('.wa-plus-smart-buttons');
    if (existingButtons) {
      existingButtons.remove();
    }
  }

  // Clear all contact tags
  private clearAllContactTags(): void {
    try {
      // Clear all tags containers
      const allTags = document.querySelectorAll('.wa-contact-tags');
      allTags.forEach(tag => tag.remove());
    } catch (error) {
      debugLogger.error('[Contact Tags] Error clearing contact tags:', error);
    }
  }

  // ==================== Plugin Methods ====================
  // Note: Plugin methods extracted to PluginManager
}
