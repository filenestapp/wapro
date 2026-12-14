import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';

/**
 * Message text extraction configuration
 */
export interface TextExtractionConfig {
  /** Whether to use strict mode (only exact selectors) */
  strict?: boolean;
  /** Fallback to element text content if no selector matches */
  useFallback?: boolean;
  /** Custom selectors to try before default selectors */
  customSelectors?: string[];
}

/**
 * MessageTextExtractor - Extracts text content from WhatsApp message elements

Handles multiple WhatsApp message formats with fallback strategies.
 */
export class MessageTextExtractor extends Singleton<MessageTextExtractor> {
  constructor() {
    super();
  }

  /**
   * Extract text message from a WhatsApp message element
   *
   * Tries multiple selectors in order to find the text content, with fallback
   * to the element's own text content if no selector matches.
   *
   * @param messageElement - The message element to extract text from
   * @param config - Optional configuration for extraction behavior
   * @returns Extracted text content, or empty string if extraction fails
   */
  extractText(messageElement: HTMLElement, config?: TextExtractionConfig): string {
    const text = this.tryExtractWithSelectors(messageElement, config);

    if (!text && config?.useFallback !== false) {
      // Fallback to messageElement's own text content
      const fallbackText = messageElement.textContent?.trim() || '';
      if (fallbackText) {
        debugLogger.log('[MessageTextExtractor] Used fallback text extraction');
        return fallbackText;
      }
    }

    return text || '';
  }

  /**
   * Extract text using a specific selector
   *
   * @param messageElement - The message element
   * @param selector - CSS selector to use
   * @returns Extracted text or null if not found
   */
  extractWithSelector(messageElement: HTMLElement, selector: string): string | null {
    const element = messageElement.querySelector(selector);
    if (element) {
      const text = element.textContent?.trim();
      if (text) {
        return text;
      }
    }
    return null;
  }

  /**
   * Extract selectable text (used for copy/quote operations)
   *
   * @param messageElement - The message element
   * @returns Extracted selectable text
   */
  extractSelectableText(messageElement: HTMLElement): string {
    const selectors = [
      'span[data-testid="selectable-text"][dir="ltr"]',
      'span[data-testid="selectable-text"]',
      '[class*="copyable-text"]',
      '[class*="selectable-text"]',
    ];

    for (const selector of selectors) {
      const text = this.extractWithSelector(messageElement, selector);
      if (text) {
        return text;
      }
    }

    // Fallback
    return messageElement.textContent?.trim() || '';
  }

  /**
   * Extract quoted/replied message text rendered inside the current message DOM.
   *
   * WhatsApp may expose only quotedMsgId in the message model while the quoted
   * text is still visible in DOM, especially for album/media replies.
   */
  extractQuotedMentionText(messageElement: HTMLElement): string {
    const selectors = [
      'span[data-testid="selectable-text"].quoted-mention',
      '.quoted-mention',
    ];

    for (const selector of selectors) {
      const text = this.extractWithSelector(messageElement, selector);
      if (text) {
        return text.replace(/\s*\n\s*/g, '\n').trim();
      }
    }

    return '';
  }

  /**
   * Try extracting text with configured selectors
   *
   * @param messageElement - The message element
   * @param config - Optional configuration
   * @returns Extracted text or empty string
   */
  private tryExtractWithSelectors(
    messageElement: HTMLElement,
    config?: TextExtractionConfig
  ): string {
    // Try custom selectors first if provided
    if (config?.customSelectors) {
      for (const selector of config.customSelectors) {
        const text = this.extractWithSelector(messageElement, selector);
        if (text) {
          return text;
        }
      }
    }

    // Default selectors in priority order
    const defaultSelectors = config?.strict
      ? [
          'span[data-testid="selectable-text"][dir="ltr"]',
          'span[data-testid="selectable-text"]',
        ]
      : [
          'span[data-testid="selectable-text"][dir="ltr"]',
          'span[data-testid="selectable-text"]',
          '[class*="copyable-text"]',
          '[class*="selectable-text"]',
        ];

    for (const selector of defaultSelectors) {
      const text = this.extractWithSelector(messageElement, selector);
      if (text) {
        debugLogger.log(`[MessageTextExtractor] Text extracted with selector: ${selector}`);
        return text;
      }
    }

    debugLogger.warn('[MessageTextExtractor] No text extracted with any selector');
    return '';
  }

  /**
   * Check if message element contains extractable text
   *
   * @param messageElement - The message element to check
   * @returns Whether text can be extracted
   */
  hasExtractableText(messageElement: HTMLElement): boolean {
    const text = this.extractText(messageElement, { useFallback: false });
    return text.length > 0;
  }

  /**
   * Get text length without extracting
   *
   * @param messageElement - The message element
   * @returns Text character count
   */
  getTextLength(messageElement: HTMLElement): number {
    const text = this.extractText(messageElement);
    return text.length;
  }

  /**
   * Extract text with length limit
   *
   * @param messageElement - The message element
   * @param maxLength - Maximum characters to extract
   * @returns Extracted text, truncated if necessary
   */
  extractTextWithLimit(messageElement: HTMLElement, maxLength: number): string {
    const text = this.extractText(messageElement);
    if (text.length <= maxLength) {
      return text;
    }
    return text.substring(0, maxLength) + '...';
  }
}
