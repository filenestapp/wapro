import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { toast } from '../../../utils/toastUtils';
import { PermissionService } from '../../PermissionService';
import { LANGUAGES } from '../../../../src/config/languageConfig';
import { t } from '../../i18nService';
import { postMessageToWindow } from '../../../utils/utils';
import { WAProService } from '../../WAProService';

/**
 * Button configuration interface
 */
export interface ButtonConfig {
  showSmartReplyBtn: boolean;
  showTranslateBtn: boolean;
  showScreenshotBtn: boolean;
  showQuickReplyBtn: boolean;
  showAIAnalysisBtn: boolean;
  showSettingsBtn: boolean;
}

/**
 * ButtonManager - Manages button creation and configuration

Handles all button-related functionality:
- Button configuration management
- Button creation for all 6 button types
- Icon and style application
 */
export class ButtonManager extends Singleton<ButtonManager> {
  private config: ButtonConfig = {
    showSmartReplyBtn: true,
    showTranslateBtn: true,
    showScreenshotBtn: true,
    showQuickReplyBtn: true,
    showAIAnalysisBtn: true,
    showSettingsBtn: true,
  };

  private waPro?: WAProService;
  private chatId: string = '';
  private customData?: any;
  private contactInfo?: any;

  constructor() {
    super();
  }

  /**
   * Initialize manager with chat context
   */
  initialize(waPro: WAProService, chatId: string, customData?: any, contactInfo?: any): void {
    this.waPro = waPro;
    this.chatId = chatId;
    this.customData = customData;
    this.contactInfo = contactInfo;
  }

  /**
   * Update button configuration
   */
  updateConfig(config: ButtonConfig): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current button configuration
   */
  getConfig(): ButtonConfig {
    return this.config;
  }

  /**
   * Insert smart reply buttons into chat input area
   *
   * Layout:
   * - Left aligned: Smart Reply, Quick Reply, AI Assistant, AI Analysis, Settings
   * Note: Translate button is inserted separately (after lexical input)
   */
  insertButtons(footer: HTMLElement, buttonClickHandlers: {
    onSmartReply: (btn: HTMLElement) => void;
    onQuickReply: (btn: HTMLElement) => void;
    onAIAnalysis: (btn: HTMLElement) => void;
    onSettings: (btn: HTMLElement) => void;
  }): void {
    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'wa-toolbar wa-plus-smart-buttons';
    buttonContainer.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
    `;

    // Left container: Smart Reply, Quick Reply
    // Note: AI Assistant button is inserted separately by SmartReplyButtonsUI
    const leftContainer = document.createElement('div');
    leftContainer.className = 'wa-plus-left-buttons';
    leftContainer.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
    `;

    // Add buttons to left container
    if (this.config.showSmartReplyBtn && false) {
      const smartReplyBtn = this.createSmartReplyButton(buttonClickHandlers.onSmartReply);
      leftContainer.appendChild(smartReplyBtn);
    }

    if (this.config.showQuickReplyBtn) {
      const quickReplyBtn = this.createQuickReplyButton(buttonClickHandlers.onQuickReply);
      leftContainer.appendChild(quickReplyBtn);
    }

    // AI analysis and contact settings live in the WA Pro chat strip now.
    // Only add containers if they have buttons
    if (leftContainer.children.length > 0) {
      buttonContainer.appendChild(leftContainer);
    }

    // Only insert container if there are buttons to show
    if (buttonContainer.children.length > 0) {
      footer?.insertBefore(buttonContainer, footer.firstChild);
    }
  }

  /**
   * Create Smart Reply button
   */
  createSmartReplyButton(onClick: (btn: HTMLElement) => void): HTMLElement {
    const smartReplyBtn = document.createElement('button');
    const iconUrl = chrome.runtime.getURL('assets/functions/bot.svg');
    smartReplyBtn.innerHTML = `
      <span class="wa-plus-icon" data-icon-url="${iconUrl}"></span>
      ${t('smartReply')}
    `;
    smartReplyBtn.className = 'wa-plus-btn wa-btn-primary';
    this.applyIconMaskAndColor(smartReplyBtn);
    smartReplyBtn.onclick = (e) => {
      e.preventDefault();
      const perms = PermissionService.getInstance();
      if (!perms.has('smartReply')) {
        toast.error('No permission');
        return;
      }
      onClick(smartReplyBtn);
    };

    return smartReplyBtn;
  }

  /**
   * Create Translate button
   */
  createTranslateButton(
    onClick: (btn: HTMLElement, targetLanguage: string) => void,
    isCurrent: () => boolean,
  ): HTMLElement {
    // Container to hold button + language selector
    const container = document.createElement('span');
    container.dataset.waPlusButton = 'translate';
    container.style.display = 'inline-flex';
    container.style.flex = '0 1 auto';
    // Reserve space for the draft and native actions as the chat pane shrinks.
    container.style.maxWidth = 'clamp(42%, 100% - 250px, 50%)';
    container.style.minWidth = '0';
    container.style.alignItems = 'center';
    container.style.gap = '6px';
    container.style.flexWrap = 'nowrap';
    container.onkeydown = (event) => event.stopPropagation();
    container.onclick = (event) => event.stopPropagation();

    // Translate button
    const translateBtn = document.createElement('button');
    const iconUrl = chrome.runtime.getURL('assets/functions/translate.svg');
    translateBtn.innerHTML = `
      <span class="wa-plus-icon" data-icon-url="${iconUrl}"></span>
      <span>${t('toolTranslate')}</span>
    `;
    translateBtn.type = 'button';
    translateBtn.title = t('toolTranslateTitle');
    translateBtn.setAttribute('aria-label', t('toolTranslate'));
    translateBtn.onmousedown = (event) => event.preventDefault();
    translateBtn.className = 'wa-plus-btn wa-pro-tool';
    this.applyIconMaskAndColor(translateBtn);
    translateBtn.style.whiteSpace = 'nowrap';
    translateBtn.style.display = 'inline-flex';
    translateBtn.style.alignItems = 'center';
    translateBtn.style.flex = '0 0 auto';
    translateBtn.onclick = (e) => {
      e.preventDefault();
      if (!container.isConnected || !isCurrent()) return;
      const perms = PermissionService.getInstance();
      if (!perms.has('translate')) {
        toast.error('No permission');
        return;
      }
      onClick(translateBtn, langSelect.value || 'en');
    };

    // Language selector
    const langSelect = document.createElement('select');
    langSelect.id = 'wa-plus-lang-select';
    langSelect.className = 'wa-pro-lang-select';
    langSelect.setAttribute('aria-label', t('selectLanguage'));
    langSelect.style.minWidth = '0';
    langSelect.style.setProperty('field-sizing', 'content');
    langSelect.style.textOverflow = 'ellipsis';
    const current = this.customData?.language || 'en';

    // Use LANGUAGES from languageConfig
    LANGUAGES.forEach(lang => {
      const o = document.createElement('option');
      o.value = lang.code;
      o.textContent = lang.nativeName;
      if (lang.code === current) o.selected = true;
      langSelect.appendChild(o);
    });

    const updateTitle = () => {
      langSelect.title = `${t('selectLanguage')} — ${langSelect.selectedOptions[0]?.textContent}`;
    };
    updateTitle();
    langSelect.onchange = () => {
      if (!container.isConnected || !isCurrent()) return;
      updateTitle();
      const newLang = langSelect.value || 'en';
      this.customData ??= {};
      this.customData.language = newLang;
      // Notify iframe (panel) to persist contact language
      postMessageToWindow({
        type: 'UPDATE_CONTACT_LANGUAGE',
        payload: { contactId: this.chatId, language: newLang }
      });
    };

    container.appendChild(translateBtn);
    container.appendChild(langSelect);
    return container;
  }

  /**
   * Create Screenshot button
   */
  createScreenshotButton(onClick: (btn: HTMLElement) => void): HTMLElement {
    const screenshotBtn = document.createElement('button');
    const iconUrl = chrome.runtime.getURL('assets/functions/image.svg');
    screenshotBtn.innerHTML = `
      <span class="wa-plus-icon" data-icon-url="${iconUrl}"></span>
      ${t('screenshot')}
    `;
    screenshotBtn.className = 'wa-plus-btn wa-btn-accent';
    this.applyIconMaskAndColor(screenshotBtn);
    screenshotBtn.onclick = (e) => {
      e.preventDefault();
      const perms = PermissionService.getInstance();
      if (!perms.has('screenshot')) {
        toast.error('No permission');
        return;
      }
      debugLogger.log('ButtonManager: Screenshot button clicked', {
        chatId: this.chatId,
        customData: this.customData,
      });
      onClick(screenshotBtn);
    };

    return screenshotBtn;
  }

  /**
   * Create Quick Reply button
   */
  createQuickReplyButton(onClick: (btn: HTMLElement) => void): HTMLElement {
    const quickReplyBtn = document.createElement('button');
    const iconUrl = chrome.runtime.getURL('assets/functions/message-reply.svg');
    quickReplyBtn.innerHTML = `
      <span class="wa-plus-icon" data-icon-url="${iconUrl}"></span>
      <span>${t('toolQuickReply')}</span>
      <span class="wa-pro-kbd" aria-hidden="true">/</span>
    `;
    quickReplyBtn.type = 'button';
    quickReplyBtn.title = t('toolQuickReplyTitle');
    quickReplyBtn.className = 'wa-plus-btn wa-pro-tool';
    quickReplyBtn.setAttribute('data-wa-plus-button', 'quick-reply');
    this.applyIconMaskAndColor(quickReplyBtn);
    quickReplyBtn.onclick = (e) => {
      e.preventDefault();
      const perms = PermissionService.getInstance();
      if (!perms.has('quickReply')) {
        toast.error('No permission');
        return;
      }
      debugLogger.log('ButtonManager: Quick reply button clicked', {
        chatId: this.chatId,
        customData: this.customData,
      });
      onClick(quickReplyBtn);
    };

    return quickReplyBtn;
  }

  /**
   * Create Settings button
   */
  createSettingsButton(onClick: (btn: HTMLElement) => void): HTMLElement {
    const settingsBtn = document.createElement('button');
    const iconUrl = chrome.runtime.getURL('assets/functions/settings.svg');
    settingsBtn.innerHTML = `
      <span class="wa-plus-icon" data-icon-url="${iconUrl}"></span>
      ${t('settings')}
    `;
    settingsBtn.className = 'wa-plus-btn wa-btn-info';
    this.applyIconMaskAndColor(settingsBtn);
    settingsBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();

      debugLogger.log('[Settings Button] Clicked', {
        chatId: this.chatId,
        customData: this.customData,
        hasChatId: !!this.chatId
      });

      const perms = PermissionService.getInstance();
      if (!perms.has('contactSettings')) {
        debugLogger.error('[Settings Button] No permission');
        toast.error('No permission');
        return;
      }

      // Validate chatId
      if (!this.chatId) {
        debugLogger.error('[Settings Button] No chatId available');
        toast.error('Please select a chat first');
        return;
      }

      debugLogger.log('[Settings Button] Sending OPEN_CONTACT_SETTINGS message');
      // Send message to iframe to open contact settings modal
      postMessageToWindow({
        type: 'OPEN_CONTACT_SETTINGS',
        payload: {
          contactId: this.chatId,
          customData: this.customData
        }
      });
    };

    return settingsBtn;
  }

  /**
   * Create AI Analysis button
   */
  createAIAnalysisButton(onClick: (btn: HTMLElement) => void): HTMLElement {
    const aiAnalysisBtn = document.createElement('button');
    const iconUrl = chrome.runtime.getURL('assets/functions/brain.svg');
    aiAnalysisBtn.innerHTML = `
      <span class="wa-plus-icon" data-icon-url="${iconUrl}"></span>
      ${t('aiAnalysis') || 'AI Analysis'}
    `;
    aiAnalysisBtn.className = 'wa-plus-btn wa-btn-primary';
    this.applyIconMaskAndColor(aiAnalysisBtn);
    aiAnalysisBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();

      debugLogger.log('[AI Analysis Button] Clicked', {
        chatId: this.chatId,
        customData: this.customData,
        hasChatId: !!this.chatId
      });

      // Validate chatId
      if (!this.chatId) {
        debugLogger.error('[AI Analysis Button] No chatId available');
        toast.error(t('pleaseSelectChatFirst') || 'Please select a chat first');
        return;
      }

      // Store chatId in sessionStorage for auto-selection in AI Analysis page
      try {
        sessionStorage.setItem('aiAnalysisSelectedContact', this.chatId);
        debugLogger.log('[AI Analysis Button] Stored contactId in sessionStorage:', this.chatId);
      } catch (error) {
        debugLogger.error('[AI Analysis Button] Failed to store contactId:', error);
      }

      debugLogger.log('[AI Analysis Button] Sending OPEN_AI_ANALYSIS message');
      // Send message to iframe to open AI Analysis page
      postMessageToWindow({
        type: 'OPEN_AI_ANALYSIS',
        payload: {
          contactId: this.chatId,
          customData: this.customData
        }
      });
    };

    return aiAnalysisBtn;
  }

  /**
   * Apply mask-image and color based on button text color
   */
  applyIconMaskAndColor(button: HTMLElement): void {
    const icon = button.querySelector('.wa-plus-icon') as HTMLElement | null;
    if (!icon) return;
    const iconUrl = icon.getAttribute('data-icon-url') || '';
    this.applyMaskImage(icon, iconUrl);
    // Use button text color so icon matches the visual design
    const styles = getComputedStyle(button);
    const color = styles.color || '#fff';
    icon.style.backgroundColor = color;
  }

  /**
   * Apply mask image to icon element
   */
  private applyMaskImage(icon: HTMLElement, url: string): void {
    icon.style.maskImage = `url(${url})`;
  }
}
