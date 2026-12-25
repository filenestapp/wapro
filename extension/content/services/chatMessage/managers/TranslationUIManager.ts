import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { t } from '../../i18nService';

/**
 * Translation result data
 */
export interface TranslationResult {
  translatedText: string;
  sourceLanguage?: string;
  targetLanguage: string;
  confidence?: number;
}

/**
 * TranslationUIManager - Manages translation UI components

Handles display of translation results and error messages within WhatsApp message elements.
 */
export class TranslationUIManager extends Singleton<TranslationUIManager> {
  private animationsInjected: boolean = false;

  constructor() {
    super();
  }

  /**
   * Show translation result in message element
   *
   * @param messageElement - The message element to show translation in
   * @param result - Translation result data
   */
  showTranslationResult(messageElement: HTMLElement, result: TranslationResult): void {
    const translationDiv = this.createTranslationElement(result);
    this.insertIntoMessage(messageElement, translationDiv);

    debugLogger.log('[TranslationUI] Translation result shown');
  }

  /**
   * Show translation error in message element
   *
   * @param messageElement - The message element to show error in
   * @param errorMessage - Error message to display
   */
  showTranslationError(messageElement: HTMLElement, errorMessage: string): void {
    const errorDiv = this.createErrorElement(errorMessage);
    this.insertIntoMessage(messageElement, errorDiv);

    // Auto-remove error after 5 seconds
    setTimeout(() => {
      if (errorDiv.parentElement) {
        errorDiv.remove();
      }
    }, 5000);

    debugLogger.log('[TranslationUI] Translation error shown');
  }

  /**
   * Toggle translation visibility
   *
   * @param messageElement - The message element containing translation
   * @returns Whether translation is currently visible after toggle
   */
  toggleTranslationVisibility(messageElement: HTMLElement): boolean {
    const existingTranslation = messageElement.querySelector('.wa-plus-translation') as HTMLElement;

    if (!existingTranslation) {
      return false;
    }

    const isVisible = existingTranslation.style.display !== 'none';
    existingTranslation.style.display = isVisible ? 'none' : 'block';

    debugLogger.log('[TranslationUI] Translation visibility toggled:', !isVisible);
    return !isVisible;
  }

  /**
   * Remove translation from message element
   *
   * @param messageElement - The message element
   */
  removeTranslation(messageElement: HTMLElement): void {
    const translation = messageElement.querySelector('.wa-plus-translation');
    const error = messageElement.querySelector('.wa-plus-translation-error');

    if (translation) {
      translation.remove();
    }
    if (error) {
      error.remove();
    }

    debugLogger.log('[TranslationUI] Translation removed');
  }

  /**
   * Check if message has translation
   *
   * @param messageElement - The message element to check
   * @returns Whether translation exists
   */
  hasTranslation(messageElement: HTMLElement): boolean {
    return !!messageElement.querySelector('.wa-plus-translation');
  }

  /**
   * Create translation result element
   */
  private createTranslationElement(result: TranslationResult): HTMLElement {
    const translationDiv = document.createElement('div');
    translationDiv.className = 'wa-plus-translation wa-card';
    translationDiv.style.cssText = `
      background: linear-gradient(135deg, #e3f2fd 0%, #f3e5f5 100%);
      border-left: 4px solid #2196f3;
      padding: 8px 12px;
      margin-top: 6px;
      border-radius: 6px;
      font-size: 13px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
      animation: fadeIn 0.3s ease-in;
    `;

    // Create header
    const headerDiv = this.createTranslationHeader(result);
    translationDiv.appendChild(headerDiv);

    // Create content
    const contentDiv = document.createElement('div');
    contentDiv.style.cssText = `
      white-space: pre-wrap;
      color: #333;
      line-height: 1.4;
      word-wrap: break-word;
    `;
    contentDiv.textContent = result.translatedText;
    translationDiv.appendChild(contentDiv);

    // Inject animations
    this.injectAnimations();

    return translationDiv;
  }

  /**
   * Create translation header with language info and close button
   */
  private createTranslationHeader(result: TranslationResult): HTMLElement {
    const headerDiv = document.createElement('div');
    headerDiv.style.cssText = `
      color: #333;
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 6px;
      font-weight: 500;
      font-size: 12px;
    `;

    // Language info
    const languageInfo = `${result.sourceLanguage || 'auto'} → ${result.targetLanguage}`;
    const confidenceInfo = result.confidence ? ` (${Math.round(result.confidence * 100)}%)` : '';

    const titleSpan = document.createElement('span');
    titleSpan.textContent = t('translationHeader').replace('{0}', `${languageInfo}${confidenceInfo}`);
    headerDiv.appendChild(titleSpan);

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'wa-close-btn';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      const container = headerDiv.parentElement;
      if (container && container.parentElement) {
        container.parentElement.removeChild(container);
      }
    });
    headerDiv.appendChild(closeBtn);

    return headerDiv;
  }

  /**
   * Create error element
   */
  private createErrorElement(errorMessage: string): HTMLElement {
    const errorDiv = document.createElement('div');
    errorDiv.className = 'wa-plus-translation-error wa-card';
    errorDiv.style.cssText = `
      background: #ffebee;
      border-left: 4px solid #f44336;
      padding: 8px 12px;
      margin-top: 6px;
      border-radius: 6px;
      font-size: 13px;
      color: #c62828;
      display: flex;
      align-items: center;
      justify-content: space-between;
    `;

    const messageSpan = document.createElement('span');
    messageSpan.textContent = `⚠ ${errorMessage}`;
    errorDiv.appendChild(messageSpan);

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'wa-close-btn';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      if (errorDiv.parentElement) {
        errorDiv.parentElement.removeChild(errorDiv);
      }
    });
    errorDiv.appendChild(closeBtn);

    return errorDiv;
  }

  /**
   * Insert element into message at appropriate position
   */
  private insertIntoMessage(messageElement: HTMLElement, element: HTMLElement): void {
    // Find the wa-plus-message-functions container and insert after it
    const functionsContainer = messageElement.querySelector('.wa-plus-message-functions');

    if (functionsContainer && functionsContainer.parentNode) {
      // Insert after the functions container
      functionsContainer.parentNode.insertBefore(element, functionsContainer.nextSibling);
    } else {
      // Fallback: append to message element
      messageElement.appendChild(element);
    }
  }

  /**
   * Inject CSS animations
   */
  private injectAnimations(): void {
    if (this.animationsInjected) {
      return;
    }

    if (!document.head.querySelector('style[data-wa-plus-animation]')) {
      const style = document.createElement('style');
      style.setAttribute('data-wa-plus-animation', 'true');
      style.textContent = `
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(-10px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `;
      document.head.appendChild(style);
      this.animationsInjected = true;
      debugLogger.log('[TranslationUI] Animations injected');
    }
  }

  /**
   * Cleanup injected CSS styles
   * Call this when the extension is unloaded or before page reload
   */
  cleanup(): void {
    const styleTag = document.head.querySelector('style[data-wa-plus-animation]');
    if (styleTag && styleTag.parentNode) {
      styleTag.parentNode.removeChild(styleTag);
      this.animationsInjected = false;
      debugLogger.log('[TranslationUIManager] CSS animations cleaned up');
    }
  }

  /**
   * Get cleanup status
   */
  isCleanedUp(): boolean {
    return !this.animationsInjected || !document.head.querySelector('style[data-wa-plus-animation]');
  }
}
