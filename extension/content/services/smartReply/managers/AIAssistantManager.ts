import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { toast } from '../../../utils/toastUtils';
import { CustomData } from '../../../../src/types/whatsapp';
import { ApiProxyService } from '../../ApiProxyService';
import { t as contentT } from '../../i18nService';
import { WAProService } from '../../WAProService';
import { postMessageToWindow } from '../../../utils/utils';

/** Later than this the waiting text is not shown any more. */
const WAITING_TEXT_MS = 3000;

/**
 * AIAssistantManager - Manages AI Assistant state and animation

Handles AI Assistant functionality including:
- Enable/disable state management
- Bot info validation
- Animation lifecycle
- Request cancellation
*/
export class AIAssistantManager extends Singleton<AIAssistantManager> {
  private enabled: boolean = false;
  private customData?: CustomData;
  private chatId: string = '';
  private waPro?: WAProService;

  // Animation state
  private animating: boolean = false;
  private buttonRef?: HTMLElement;
  /** Takes the waiting text out of the message box again. */
  private removeWaitingText?: () => void;

  // Cancellation state
  private abortController?: AbortController;
  private cancelTimeout?: NodeJS.Timeout;
  private cancelButtonRef?: HTMLElement;

  constructor() {
    super();
  }

  /**
   * Initialize manager with chat context
   */
  initialize(customData: CustomData, chatId: string, waPro: WAProService): void {
    this.customData = customData;
    this.chatId = chatId;
    this.waPro = waPro;
    this.enabled = customData?.aiAssistantEnabled || false;

    debugLogger.log('[AIAssistantManager] Initialized for chat', chatId, 'with enabled state:', this.enabled);
  }

  /**
   * Check if AI Assistant is enabled for current chat
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Toggle AI Assistant state for current chat
   *
   * @param isOpen - Whether WhatsApp still shows this chat. If not, nothing changes and the answer is null.
   */
  async toggle(isOpen: () => Promise<boolean>): Promise<boolean | null> {
    const currentState = this.isEnabled();
    const newState = !currentState;

    // If enabling AI Assistant, check if bot info is configured
    if (newState) {
      const botInfoValid = await this.checkBotInfo();
      if (!botInfoValid) {
        // Bot info is not configured, notify caller to open settings
        debugLogger.log('[AIAssistantManager] Bot info not configured, should open settings');
        return await isOpen() ? false : null;
      }
    }

    if (!await isOpen()) return null;

    // Update local state
    this.enabled = newState;
    if (this.customData) {
      this.customData.aiAssistantEnabled = newState;
    }

    // Notify iframe (panel) to persist contact AI Assistant state
    debugLogger.log('[AI Assistant] Sending UPDATE_CONTACT_AI_ASSISTANT event:', { contactId: this.chatId, enabled: newState });
    postMessageToWindow({
      type: 'UPDATE_CONTACT_AI_ASSISTANT',
      payload: { contactId: this.chatId, enabled: newState }
    });

    debugLogger.log('[AIAssistantManager] AI Assistant toggled for chat', this.chatId, ':', newState);
    return newState;
  }

  /**
   * Set AI Assistant enabled state
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.customData) {
      this.customData.aiAssistantEnabled = enabled;
    }
  }

  /**
   * Check if AI Assistant bot info is configured (global settings)
   */
  private async checkBotInfo(): Promise<boolean> {
    try {
      const botInfo = await this.getBotInfo();
      if (!botInfo) {
        return false;
      }

      // Check required fields: role and workContent
      const hasRole = botInfo.role && botInfo.role.trim().length > 0;
      const hasWorkContent = botInfo.workContent && botInfo.workContent.trim().length > 0;

      return hasRole && hasWorkContent;
    } catch (error) {
      debugLogger.error('[AIAssistantManager] Error checking bot info:', error);
      return false;
    }
  }

  /**
   * Get AI Assistant bot info for AI context
   */
  async getBotInfo(): Promise<any> {
    try {
      const apiProxy = ApiProxyService.getInstance();
      const response = await apiProxy.sendToIframe({
        type: 'GET_AI_ASSISTANT_BOT_INFO',
        payload: {}
      });

      if (response?.payload?.success && response?.payload?.data) {
        return response.payload.data;
      }

      return null;
    } catch (error) {
      debugLogger.error('[AIAssistantManager] Error getting bot info:', error);
      return null;
    }
  }

  /**
   * Start AI Assistant waiting animation
   */
  startAnimation(button: HTMLElement, chatId?: string): void {
    if (this.animating || !button) return;

    const targetChatId = chatId || this.chatId;
    this.animating = true;
    this.buttonRef = button;

    const iconSpan = button.querySelector('.wa-plus-icon') as HTMLElement;
    const textSpan = button.querySelector('span:last-child') as HTMLElement;
    const originalText = textSpan?.textContent || '';

    // Animate icon - bounce effect
    if (iconSpan) {
      iconSpan.style.animation = 'bounce 0.5s ease-in-out infinite';
    }

    // Animate text - wave effect through letters
    if (textSpan) {
      const letters = originalText.split('');
      textSpan.innerHTML = letters.map((letter, i) =>
        `<span style="display: inline-block; animation: wave 0.6s ease-in-out ${i * 0.05}s infinite;">${letter}</span>`
      ).join('');
    }

    // Show the waiting message in the message box, if the user is not writing there
    const { waPro } = this;
    if (waPro && targetChatId) {
      const waitingText = contentT('aiAssistantThinking') || '🤖 AI is thinking...';
      const failed = (error: unknown) => debugLogger.warn('[AIAssistantManager] Waiting text not changed:', error);
      const filled = waPro.fillEmptyInput(waitingText, targetChatId, Date.now() + WAITING_TEXT_MS).catch(failed);
      this.removeWaitingText = () => {
        filled.then(result => {
          if (result && result !== 'OCCUPIED') return waPro.removeInputText(waitingText, targetChatId);
        }).catch(failed);
      };
    }

    // Create AbortController for cancellation
    this.abortController = new AbortController();

    // Show cancel button after 60 seconds
    this.cancelTimeout = setTimeout(() => {
      if (this.animating) {
        this.showCancelButton(button);
      }
    }, 60000); // 60 seconds
  }

  /**
   * Stop AI Assistant waiting animation
   */
  stopAnimation(): void {
    if (!this.animating || !this.buttonRef) return;

    this.animating = false;
    const button = this.buttonRef;
    const iconSpan = button.querySelector('.wa-plus-icon') as HTMLElement;
    const textSpan = button.querySelector('span:last-child') as HTMLElement;

    // Remove icon animation
    if (iconSpan) {
      iconSpan.style.animation = '';
    }

    // Restore original text
    if (textSpan) {
      const originalText = contentT('aiAssistant') || 'AI Assistant';
      textSpan.textContent = originalText;
    }

    this.removeWaitingText?.();
    this.removeWaitingText = undefined;

    // Clear cancel timeout
    if (this.cancelTimeout) {
      clearTimeout(this.cancelTimeout);
      this.cancelTimeout = undefined;
    }

    // Remove cancel button if exists
    if (this.cancelButtonRef) {
      this.cancelButtonRef.remove();
      this.cancelButtonRef = undefined;
    }

    // Clear AbortController
    this.abortController = undefined;
  }

  /**
   * Show cancel button next to AI Assistant button
   */
  private showCancelButton(button: HTMLElement): void {
    if (this.cancelButtonRef) return;

    const cancelButton = document.createElement('button');
    cancelButton.className = 'wa-plus-btn wa-btn-danger';
    cancelButton.style.cssText = `
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 6px 12px;
      margin-left: 4px;
      font-size: 12px;
      background-color: #ef4444;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      transition: all 0.2s;
    `;

    // Add cancel icon (X)
    const iconSpan = document.createElement('span');
    iconSpan.innerHTML = '✕';
    iconSpan.style.cssText = `
      font-size: 14px;
      font-weight: bold;
    `;

    const textSpan = document.createElement('span');
    textSpan.textContent = contentT('cancel') || 'Cancel';
    textSpan.style.cssText = `
      font-size: 12px;
    `;

    cancelButton.appendChild(iconSpan);
    cancelButton.appendChild(textSpan);

    // Add hover effect
    cancelButton.onmouseenter = () => {
      cancelButton.style.backgroundColor = '#dc2626';
    };
    cancelButton.onmouseleave = () => {
      cancelButton.style.backgroundColor = '#ef4444';
    };

    // Add click handler
    cancelButton.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await this.cancel();
    };

    // Insert cancel button after AI Assistant button
    button.insertAdjacentElement('afterend', cancelButton);
    this.cancelButtonRef = cancelButton;

    debugLogger.log('[AIAssistantManager] Cancel button shown');
  }

  /**
   * Cancel AI Assistant request
   */
  private async cancel(): Promise<void> {
    debugLogger.log('[AIAssistantManager] Cancelling request...');

    // Abort the request
    if (this.abortController) {
      this.abortController.abort();
    }

    // Show cancellation message
    toast.info(contentT('aiAssistantCancelled') || 'AI Assistant request cancelled');

    // Stop animation
    this.stopAnimation();
  }

  /**
   * Get AbortSignal for current AI Assistant request
   */
  getAbortSignal(): AbortSignal | undefined {
    return this.abortController?.signal;
  }

  /**
   * Get custom data for iframe communication
   */
  getCustomData(): CustomData | undefined {
    return this.customData;
  }

  /**
   * Get chat ID
   */
  getChatId(): string {
    return this.chatId;
  }

  /**
   * Add animation keyframes if not already added
   */
  static ensureAnimationStyles(): void {
    if (!document.getElementById('ai-assistant-animations')) {
      const style = document.createElement('style');
      style.id = 'ai-assistant-animations';
      style.textContent = `
        @keyframes bounce {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-8px); }
        }
        @keyframes wave {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-5px); }
        }
      `;
      document.head.appendChild(style);
    }
  }
}
