import { LANGUAGES } from '../config/languageConfig.js';
import { debugLogger } from '../utils/debug';
import { apiClient } from './apiClient';
import { dbUtils } from '../utils/database';

/**
 * AI Service - Handles AI-powered features like translation, smart replies, etc.
 */
class AIService {
  constructor() {
    this.apiClient = apiClient;
    this.dbUtils = dbUtils;
  }

  /**
   * Translate text to target language
   * @param {string} text - Text to translate
   * @param {string} targetLanguage - Target language code
   * @returns {Promise<{translatedText: string, sourceLanguage?: string, confidence?: number}>}
   */
  async translateText(text, targetLanguage) {
    if (!text || !text.trim()) {
      throw new Error('Text is required for translation');
    }

    if (!targetLanguage) {
      throw new Error('Target language is required');
    }

    const validLanguages = LANGUAGES.map(lang => lang.code);
    if (!validLanguages.includes(targetLanguage)) {
      throw new Error(`Invalid target language: ${targetLanguage}`);
    }

    try {
      // Check cache first
      const cached = await this.dbUtils.getTranslationCache(text, targetLanguage);
      if (cached) {
        debugLogger.log('Translation cache hit:', text.substring(0, 50));
        return {
          translatedText: cached.translatedText,
          sourceLanguage: cached.sourceLanguage,
          confidence: cached.confidence
        };
      }

      // Call API using authenticated apiClient
      const response = await this.apiClient.request('/user/ai/normalTranslator', {
        method: 'POST',
        body: {
          text: text.trim(),
          targetLanguage
        }
      });

      const result = {
        translatedText: response.data.translatedText,
        sourceLanguage: response.data.sourceLanguage,
        confidence: response.data.confidence
      };

      // Cache successful translation
      try {
        await this.dbUtils.setTranslationCache(
          text,
          targetLanguage,
          result.translatedText,
          result.sourceLanguage,
          result.confidence
        );
      } catch (cacheError) {
        debugLogger.warn('Failed to cache translation:', cacheError);
        // Don't fail the translation if caching fails
      }

      return result;
    } catch (error) {
      debugLogger.error('Translation error:', error);
      throw error;
    }
  }

  /**
   * Clear all translation cache
   * @returns {Promise<void>}
   */
  async clearTranslationCache() {
    try {
      await this.dbUtils.clearTranslationCache();
      debugLogger.log('Translation cache cleared');
    } catch (error) {
      debugLogger.error('Failed to clear translation cache:', error);
      throw error;
    }
  }

  /**
   * Get translation cache statistics
   * @returns {Promise<{totalEntries: number, expiredEntries: number}>}
   */
  async getTranslationCacheStats() {
    try {
      return await this.dbUtils.getTranslationCacheStats();
    } catch (error) {
      debugLogger.error('Failed to get translation cache stats:', error);
      return { totalEntries: 0, expiredEntries: 0 };
    }
  }

  /**
   * Get supported languages for translation
   * @returns {Array<{code: string, name: string}>}
   */
  getSupportedLanguages() {
    return LANGUAGES;
  }

  /**
   * Translate text with chat context
   * @param {Object} chatContent - Chat context for better translation
   * @param {string} text - Text to translate
   * @param {string} targetLanguage - Target language code
   * @returns {Promise<{translatedText: string, sourceLanguage?: string, confidence?: number}>}
   */
  async translateChat(chatContent, text, targetLanguage) {
    if (!text || !text.trim()) {
      throw new Error('Text is required for translation');
    }

    if (!targetLanguage) {
      throw new Error('Target language is required');
    }

    try {
      const response = await this.apiClient.request('/user/ai/translator', {
        method: 'POST',
        body: {
          chatContent,
          text: text.trim(),
          targetLanguage
        }
      });

      return {
        translatedText: response.data.translatedText,
        sourceLanguage: response.data.sourceLanguage,
        confidence: response.data.confidence
      };
    } catch (error) {
      debugLogger.error('Translation with context error:', error);
      throw error;
    }
  }

  /**
   * Generate smart replies based on chat messages
   * @param {Array} messages - Array of chat messages
   * @param {string} outputLanguage - Output language for replies (default: 'en')
   * @returns {Promise<{summarize: string, questions: Array, todos: Array, replies: Array}>}
   */
  async generateSmartReplies(messages, outputLanguage = 'en') {
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      throw new Error('Messages array is required for smart reply generation');
    }

    try {
      const response = await this.apiClient.request('/user/ai/generateSmartReplies', {
        method: 'POST',
        body: {
          messages,
          outputLanguage
        }
      });

      return response.data;
    } catch (error) {
      debugLogger.error('Smart reply generation error:', error);
      throw error;
    }
  }

  /**
   * Execute AI function based on message context
   * @param {string} messageText - Message text to process
   * @param {string} functionName - Function name to execute registered on the server
   * @returns {Promise<Object>}
   */
  async executeFunctionClick(messageText, functionName) {
    if (!messageText || !messageText.trim()) {
      throw new Error('Message text is required');
    }

    if (!functionName) {
      throw new Error('Function name is required');
    }

    try {
      const response = await this.apiClient.request('/user/ai/functionClick', {
        method: 'POST',
        body: {
          messageText: messageText.trim(),
          function: functionName
        }
      });

      return response.data;
    } catch (error) {
      debugLogger.error('Function execution error:', error);
      throw error;
    }
  }
}

// Export singleton instance
export const aiService = new AIService();

// Export class for testing or custom instances
export default AIService;
