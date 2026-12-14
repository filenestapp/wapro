import { LANGUAGES } from '../config/languageConfig.js';
import { debugLogger } from '../utils/debug';
import { apiClient } from './apiClient';
import { dbUtils } from '../utils/database';

/**
 * Translation result interface
 */
export interface TranslationResult {
  translatedText: string;
  sourceLanguage?: string;
  confidence?: number;
}

/**
 * Translation API response interface
 */
interface TranslationApiResponse {
  translatedText: string;
  sourceLanguage: string;
  confidence: number;
}

/**
 * Translation cache stats interface
 */
export interface TranslationCacheStats {
  totalEntries: number;
  expiredEntries: number;
}

/**
 * Translate text to target language
 * @param text - Text to translate
 * @param targetLanguage - Target language code
 * @returns Translation result
 */
export const translateText = async (
  text: string,
  targetLanguage: string
): Promise<TranslationResult> => {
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
    const cached = await dbUtils.getTranslationCache(text, targetLanguage);
    if (cached) {
      debugLogger.log('Translation cache hit:', text.substring(0, 50));
      return {
        translatedText: cached.translatedText,
        sourceLanguage: cached.sourceLanguage,
        confidence: cached.confidence
      };
    }

    // Call API using authenticated apiClient with extended timeout for AI operations
    const response = await apiClient.request<TranslationApiResponse>('/user/ai/normalTranslator', {
      method: 'POST',
      body: {
        text: text.trim(),
        targetLanguage
      },
      timeout: 120000 // 120 seconds timeout for AI translation
    });

    const result: TranslationResult = {
      translatedText: response?.data?.translatedText || '',
      sourceLanguage: response?.data?.sourceLanguage || '',
      confidence: response?.data?.confidence || 0
    };

    // Cache successful translation
    try {
      await dbUtils.setTranslationCache(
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
};

/**
 * Clear all translation cache
 */
export const clearTranslationCache = async (): Promise<void> => {
  try {
    await dbUtils.clearTranslationCache();
    debugLogger.log('Translation cache cleared');
  } catch (error) {
    debugLogger.error('Failed to clear translation cache:', error);
    throw error;
  }
};

/**
 * Get translation cache statistics
 * @returns Cache statistics
 */
export const getTranslationCacheStats = async (): Promise<TranslationCacheStats> => {
  try {
    return await dbUtils.getTranslationCacheStats();
  } catch (error) {
    debugLogger.error('Failed to get translation cache stats:', error);
    return { totalEntries: 0, expiredEntries: 0 };
  }
};

/**
 * Translation service
 */
const translateService = {
  translateText,
  clearTranslationCache,
  getTranslationCacheStats,
};

export default translateService;
