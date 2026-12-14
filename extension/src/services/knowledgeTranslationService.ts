import { Constants } from '../constants/Contants';
import { debugLogger } from '../utils/debug';
import { KnowledgeData } from '../types/whatsapp';
import { db } from '../utils/database';
import translateService from './translateService';

/**
 * Time-based reply structure for translation
 */
interface TimeBasedReplyTranslation {
  name: string;
  message: string;
}

/**
 * Knowledge entry structure for translation
 */
interface KnowledgeEntryTranslation {
  title: string;
  answer: string;
}

/**
 * Translated knowledge data structure
 */
export interface TranslatedLanguageInfo {
  data: KnowledgeData;
  translatedAt: Date;
}

/**
 * Map of language codes to translated data
 */
export interface TranslatedLanguagesMap {
  [languageCode: string]: TranslatedLanguageInfo;
}

/**
 * Service for managing knowledge base translations
 */
class KnowledgeTranslationService {
  /**
   * Get all translated languages for knowledge base
   */
  async getTranslatedLanguages(): Promise<TranslatedLanguagesMap> {
    try {
      const translations = await db.knowledgeTranslations.toArray();
      const result: TranslatedLanguagesMap = {};
      translations.forEach(translation => {
        result[translation.languageCode] = {
          data: translation.data,
          translatedAt: translation.translatedAt,
        };
      });
      return result;
    } catch (error) {
      debugLogger.error('Failed to get translated languages:', error);
      return {};
    }
  }

  /**
   * Translate all knowledge base content to a target language
   * @param targetLanguage - Target language code
   * @param knowledgeData - Knowledge data containing autoReplyMessage, timeBasedReplies, and knowledgeEntries
   * @returns Translated knowledge data
   */
  async translateKnowledgeBase(
    targetLanguage: string,
    knowledgeData: KnowledgeData
  ): Promise<KnowledgeData> {
    try {
      // Prepare the data to be translated as JSON string
      const dataToTranslate = {
        autoReplyMessage: knowledgeData.autoReplyMessage || '',
        timeBasedReplies: (knowledgeData.timeBasedReplies || []).map(rule => ({
          name: rule.name,
          message: rule.message,
        })),
        knowledgeEntries: (knowledgeData.knowledgeEntries || []).map(entry => ({
          title: entry.title,
          answer: entry.answer,
        })),
        knowledgeReplyMessage: knowledgeData.knowledgeReplyMessage || Constants.KNOWLEDGE_REPLY_MESSAGE,
      };

      // Convert to JSON string for translation
      const jsonString = JSON.stringify(dataToTranslate, null, 2);

      debugLogger.log('Translating knowledge base to', targetLanguage);
      debugLogger.log('Data size:', jsonString.length, 'characters');

      // Call translation service
      const result = await translateService.translateText(jsonString, targetLanguage);

      // Parse the translated JSON
      let translatedData: {
        autoReplyMessage?: string;
        timeBasedReplies?: TimeBasedReplyTranslation[];
        knowledgeEntries?: KnowledgeEntryTranslation[];
        knowledgeReplyMessage?: string;
      };
      try {
        if(typeof result.translatedText === 'string'){
          translatedData = JSON.parse(result.translatedText);
        }else{
          translatedData = result.translatedText;
        }
      } catch (parseError) {
        debugLogger.error('Failed to parse translated JSON:', parseError);
        throw new Error('Translation returned invalid JSON format');
      }

      // Merge translated data back with original structure
      const translatedKnowledgeData: KnowledgeData = {
        autoReplyMessage: translatedData.autoReplyMessage || '',
        timeBasedReplies: (knowledgeData.timeBasedReplies || []).map((rule, index) => ({
          ...rule,
          name: translatedData.timeBasedReplies?.[index]?.name || rule.name,
          message: translatedData.timeBasedReplies?.[index]?.message || rule.message,
        })),
        knowledgeEntries: (knowledgeData.knowledgeEntries || []).map((entry, index) => ({
          ...entry,
          title: translatedData.knowledgeEntries?.[index]?.title || entry.title,
          answer: translatedData.knowledgeEntries?.[index]?.answer || entry.answer,
        })),
        knowledgeReplyMessage: translatedData.knowledgeReplyMessage || Constants.KNOWLEDGE_REPLY_MESSAGE,
      };

      return translatedKnowledgeData;
    } catch (error) {
      debugLogger.error('Failed to translate knowledge base:', error);
      throw error;
    }
  }

  /**
   * Save translated knowledge base
   * @param language - Language code
   * @param translatedData - Translated knowledge data
   */
  async saveTranslation(language: string, translatedData: KnowledgeData): Promise<void> {
    try {
      // Validate language parameter
      if (!language || typeof language !== 'string' || language.trim() === '') {
        throw new Error('Invalid language code provided to saveTranslation');
      }

      await db.knowledgeTranslations.put({
        languageCode: language,
        data: translatedData,
        translatedAt: new Date(),
      });
      debugLogger.log(`Saved translation for language: ${language}`);
    } catch (error) {
      debugLogger.error('Failed to save translation:', error);
      throw error;
    }
  }

  /**
   * Get translated knowledge base for a specific language
   * @param language - Language code
   * @returns Translated knowledge data or null if not found
   */
  async getTranslation(language: string): Promise<KnowledgeData | null> {
    try {
      // Validate language parameter
      if (!language || typeof language !== 'string' || language.trim() === '') {
        debugLogger.warn('Invalid language code provided to getTranslation:', language);
        return null;
      }

      const translation = await db.knowledgeTranslations.get(language);
      return translation?.data || null;
    } catch (error) {
      debugLogger.error('Failed to get translation:', error);
      return null;
    }
  }

  /**
   * Delete translation for a specific language
   * @param language - Language code
   */
  async deleteTranslation(language: string): Promise<void> {
    try {
      // Validate language parameter
      if (!language || typeof language !== 'string' || language.trim() === '') {
        throw new Error('Invalid language code provided to deleteTranslation');
      }

      await db.knowledgeTranslations.delete(language);
      debugLogger.log(`Deleted translation for language: ${language}`);
    } catch (error) {
      debugLogger.error('Failed to delete translation:', error);
      throw error;
    }
  }

  /**
   * Check if a language has been translated
   * @param language - Language code
   * @returns Whether the language has been translated
   */
  async hasTranslation(language: string): Promise<boolean> {
    try {
      // Validate language parameter
      if (!language || typeof language !== 'string' || language.trim() === '') {
        debugLogger.warn('Invalid language code provided to hasTranslation:', language);
        return false;
      }

      const translation = await db.knowledgeTranslations.get(language);
      return !!translation;
    } catch (error) {
      debugLogger.error('Failed to check translation:', error);
      return false;
    }
  }

  /**
   * Get list of all translated language codes
   * @returns Array of translated language codes
   */
  async getTranslatedLanguageCodes(): Promise<string[]> {
    try {
      const translations = await db.knowledgeTranslations.toArray();
      return translations.map(t => t.languageCode);
    } catch (error) {
      debugLogger.error('Failed to get translated language codes:', error);
      return [];
    }
  }

  /**
   * Clear all translations
   */
  async clearAllTranslations(): Promise<void> {
    try {
      await db.knowledgeTranslations.clear();
      debugLogger.log('Cleared all translations');
    } catch (error) {
      debugLogger.error('Failed to clear translations:', error);
      throw error;
    }
  }

  /**
   * Get translation count
   * @returns Number of translations
   */
  async getTranslationCount(): Promise<number> {
    try {
      return await db.knowledgeTranslations.count();
    } catch (error) {
      debugLogger.error('Failed to get translation count:', error);
      return 0;
    }
  }
}

export const knowledgeTranslationService = new KnowledgeTranslationService();
export default knowledgeTranslationService;
