// Translation Cache Service using Dexie

import Dexie, { Table } from 'dexie';
import { debugLogger } from '../utils/debug';
import { TranslationResult } from './TranslateService';
import { Singleton } from '../utils/Singleton';

export interface CachedTranslation {
  messageId: string;
  originalText: string;
  translatedText: string;
  targetLanguage: string;
  sourceLanguage?: string;
  confidence?: number;
  timestamp: number;
  chatId?: string;
  expiresAt: number; // Expiration timestamp
}

export interface CachedSmartReply {
  cacheKey: string;
  chatId: string;
  lastMessageId: string;
  outputLanguage: string;
  data: any; // Smart reply response data
  timestamp: number;
  expiresAt: number; // Expiration timestamp
}

export interface CachedFunctionResult {
  cacheKey: string;
  functionName: string;
  messageId: string;
  messageText: string;
  chatId: string;
  data: any; // Function response data
  timestamp: number;
  expiresAt: number; // Expiration timestamp
}

export interface CachedMediaUrl {
  messageId: string;
  serialized: string;
  mediaUrl: string;
  timestamp: number;
  expiresAt: number; // Expiration timestamp (media URLs can expire)
}

export interface TranslationCacheConfig {
  maxCacheSize: number;
  cacheExpiryHours: number;
}

class TranslationCacheDatabase extends Dexie {
  translations!: Table<CachedTranslation, string>;
  smartReplies!: Table<CachedSmartReply, string>;
  functionResults!: Table<CachedFunctionResult, string>;
  mediaUrls!: Table<CachedMediaUrl, string>;

  constructor() {
    super('WAProTranslationCache');

    this.version(1).stores({
      translations: 'messageId, targetLanguage, chatId, timestamp, expiresAt'
    });

    this.version(2).stores({
      translations: 'messageId, targetLanguage, chatId, timestamp, expiresAt',
      smartReplies: 'cacheKey, chatId, lastMessageId, outputLanguage, timestamp, expiresAt'
    });

    this.version(3).stores({
      translations: 'messageId, targetLanguage, chatId, timestamp, expiresAt',
      smartReplies: 'cacheKey, chatId, lastMessageId, outputLanguage, timestamp, expiresAt',
      functionResults: 'cacheKey, functionName, messageId, chatId, timestamp, expiresAt'
    });

    this.version(4).stores({
      translations: 'messageId, targetLanguage, chatId, timestamp, expiresAt',
      smartReplies: 'cacheKey, chatId, lastMessageId, outputLanguage, timestamp, expiresAt',
      functionResults: 'cacheKey, functionName, messageId, chatId, timestamp, expiresAt',
      mediaUrls: 'serialized, messageId, timestamp, expiresAt'
    });
  }
}

export class TranslationCacheService extends Singleton<TranslationCacheService> {
  private db: TranslationCacheDatabase;
  private config: TranslationCacheConfig;
  private dbInitialized: boolean = false;
  private initPromise: Promise<void> | null = null;

  constructor(config?: Partial<TranslationCacheConfig>) {
    super();
    this.config = {
      maxCacheSize: 1000, // Maximum number of cached translations
      cacheExpiryHours: 24 * 7, // 7 days
      ...config,
    };

    this.db = new TranslationCacheDatabase();
  }

  /**
   * Initialize the database (lazy, only once)
   */
  private async initDB(): Promise<void> {
    // Already initialized, return immediately
    if (this.dbInitialized) {
      return;
    }

    // Initialization in progress, wait for it
    if (this.initPromise) {
      return this.initPromise;
    }

    // Start initialization
    this.initPromise = (async () => {
      try {
        await this.db.open();
        this.dbInitialized = true;
        debugLogger.log('TranslationCache: Database initialized successfully');
      } catch (error) {
        debugLogger.error('TranslationCache: Failed to open database', error);
        this.initPromise = null; // Reset on failure to allow retry
        throw new Error('Failed to open translation cache database');
      }
    })();

    return this.initPromise;
  }

  /**
   * Get cached translation for a message
   */
  async getCachedTranslation(
    messageId: string,
    targetLanguage: string,
    originalText?: string
  ): Promise<CachedTranslation | null> {
    try {
      await this.initDB();
      
      const cached = await this.db.translations.get(messageId);
      
      if (!cached) {
        return null;
      }

      // Check if cache is expired
      if (Date.now() > cached.expiresAt) {
        debugLogger.log('TranslationCache: Cached translation expired', messageId);
        // Delete expired entry
        await this.deleteCachedTranslation(messageId);
        return null;
      }

      // Check if target language matches
      if (cached.targetLanguage !== targetLanguage) {
        debugLogger.log('TranslationCache: Target language mismatch', {
          cached: cached.targetLanguage,
          requested: targetLanguage,
        });
        return null;
      }

      // Optional: Check if original text matches (for extra validation)
      if (originalText && cached.originalText !== originalText) {
        debugLogger.log('TranslationCache: Original text mismatch, cache may be stale');
        return null;
      }

      debugLogger.log('TranslationCache: Cache hit for message', messageId);
      return cached;
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get cached translation', error);
      return null;
    }
  }

  /**
   * Cache a successful translation result
   */
  async cacheTranslation(
    messageId: string,
    result: TranslationResult,
    chatId?: string
  ): Promise<void> {
    try {
      if (!result.success || !result.translatedText) {
        debugLogger.log('TranslationCache: Not caching failed translation');
        return;
      }

      await this.initDB();

      const cachedTranslation: CachedTranslation = {
        messageId,
        originalText: result.originalText,
        translatedText: result.translatedText,
        targetLanguage: result.targetLanguage,
        sourceLanguage: result.sourceLanguage,
        confidence: result.confidence,
        timestamp: result.timestamp,
        chatId,
        expiresAt: Date.now() + (this.config.cacheExpiryHours * 60 * 60 * 1000),
      };

      await this.db.translations.put(cachedTranslation);
      
      debugLogger.log('TranslationCache: Translation cached successfully', messageId);
      
      // Cleanup old entries in background
      this.cleanupExpiredEntries();
      this.enforceMaxCacheSize();
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cache translation', error);
    }
  }

  /**
   * Delete a specific cached translation
   */
  async deleteCachedTranslation(messageId: string): Promise<void> {
    try {
      await this.initDB();
      await this.db.translations.delete(messageId);
      debugLogger.log('TranslationCache: Cached translation deleted', messageId);
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to delete cached translation', error);
    }
  }

  /**
   * Get cached translations for a specific chat
   */
  async getCachedTranslationsForChat(chatId: string): Promise<CachedTranslation[]> {
    try {
      await this.initDB();
      
      const results = await this.db.translations
        .where('chatId')
        .equals(chatId)
        .toArray();
      
      const now = Date.now();
      
      // Filter out expired entries
      const validResults = results.filter(item => item.expiresAt > now);
      
      debugLogger.log(`TranslationCache: Found ${validResults.length} cached translations for chat ${chatId}`);
      return validResults;
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get cached translations for chat', error);
      return [];
    }
  }

  /**
   * Clear all cached translations
   */
  async clearAllCache(): Promise<void> {
    try {
      await this.initDB();
      await this.db.translations.clear();
      debugLogger.log('TranslationCache: All cached translations cleared');
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to clear cache', error);
    }
  }

  /**
   * Clean up expired cache entries
   */
  private async cleanupExpiredEntries(): Promise<void> {
    try {
      await this.initDB();
      
      const now = Date.now();
      const expiredEntries = await this.db.translations
        .where('expiresAt')
        .belowOrEqual(now)
        .toArray();
      
      if (expiredEntries.length > 0) {
        const expiredIds = expiredEntries.map(entry => entry.messageId);
        await this.db.translations.bulkDelete(expiredIds);
        debugLogger.log(`TranslationCache: Cleaned up ${expiredEntries.length} expired entries`);
      }
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cleanup expired entries', error);
    }
  }

  /**
   * Enforce maximum cache size by removing oldest entries
   */
  private async enforceMaxCacheSize(): Promise<void> {
    try {
      await this.initDB();
      
      const currentCount = await this.db.translations.count();
      
      if (currentCount <= this.config.maxCacheSize) {
        return; // Within limits
      }

      // Remove oldest entries
      const excessCount = currentCount - this.config.maxCacheSize;
      const oldestEntries = await this.db.translations
        .orderBy('timestamp')
        .limit(excessCount)
        .toArray();
      
      if (oldestEntries.length > 0) {
        const oldestIds = oldestEntries.map(entry => entry.messageId);
        await this.db.translations.bulkDelete(oldestIds);
        debugLogger.log(`TranslationCache: Removed ${oldestEntries.length} oldest entries to enforce cache size limit`);
      }
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to enforce cache size limit', error);
    }
  }

  /**
   * Get cache statistics
   */
  async getCacheStats(): Promise<{
    totalEntries: number;
    expiredEntries: number;
    cacheHitRate?: number;
  }> {
    try {
      await this.initDB();
      
      const entries = await this.db.translations.toArray();
      const now = Date.now();
      const expiredEntries = entries.filter(entry => entry.expiresAt <= now).length;
      
      return {
        totalEntries: entries.length,
        expiredEntries,
      };
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get cache stats', error);
      return { totalEntries: 0, expiredEntries: 0 };
    }
  }

  /**
   * Update cache configuration
   */
  updateConfig(newConfig: Partial<TranslationCacheConfig>): void {
    this.config = { ...this.config, ...newConfig };
    debugLogger.log('TranslationCache: Configuration updated', this.config);
  }

  // Smart Reply Cache Methods

  /**
   * Get cached smart reply for a chat
   */
  async getCachedSmartReply(cacheKey: string): Promise<CachedSmartReply | null> {
    try {
      await this.initDB();
      
      const cached = await this.db.smartReplies.get(cacheKey);
      
      if (!cached) {
        return null;
      }

      // Check if cache is expired
      if (Date.now() > cached.expiresAt) {
        debugLogger.log('TranslationCache: Cached smart reply expired', cacheKey);
        // Delete expired entry
        await this.deleteCachedSmartReply(cacheKey);
        return null;
      }

      debugLogger.log('TranslationCache: Smart reply cache hit', cacheKey);
      return cached;
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get cached smart reply', error);
      return null;
    }
  }

  /**
   * Cache smart reply result
   */
  async cacheSmartReply(
    cacheKey: string,
    chatId: string,
    lastMessageId: string,
    outputLanguage: string,
    data: any
  ): Promise<void> {
    try {
      await this.initDB();

      const cachedSmartReply: CachedSmartReply = {
        cacheKey,
        chatId,
        lastMessageId,
        outputLanguage,
        data,
        timestamp: Date.now(),
        expiresAt: Date.now() + (this.config.cacheExpiryHours * 60 * 60 * 1000),
      };

      await this.db.smartReplies.put(cachedSmartReply);
      
      debugLogger.log('TranslationCache: Smart reply cached successfully', cacheKey);
      
      // Cleanup old entries in background
      this.cleanupExpiredSmartReplies();
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cache smart reply', error);
    }
  }

  /**
   * Delete a specific cached smart reply
   */
  async deleteCachedSmartReply(cacheKey: string): Promise<void> {
    try {
      await this.initDB();
      await this.db.smartReplies.delete(cacheKey);
      debugLogger.log('TranslationCache: Cached smart reply deleted', cacheKey);
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to delete cached smart reply', error);
    }
  }

  /**
   * Clear all smart reply cache
   */
  async clearSmartReplyCache(): Promise<void> {
    try {
      await this.initDB();
      await this.db.smartReplies.clear();
      debugLogger.log('TranslationCache: All smart reply cache cleared');
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to clear smart reply cache', error);
    }
  }

  /**
   * Clean up expired smart reply entries
   */
  private async cleanupExpiredSmartReplies(): Promise<void> {
    try {
      const now = Date.now();
      const expiredCount = await this.db.smartReplies
        .where('expiresAt')
        .below(now)
        .delete();
      
      if (expiredCount > 0) {
        debugLogger.log(`TranslationCache: Cleaned up ${expiredCount} expired smart reply entries`);
      }
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cleanup expired smart replies', error);
    }
  }

  /**
   * Get smart reply cache statistics
   */
  async getSmartReplyCacheStats(): Promise<{
    totalEntries: number;
    expiredEntries: number;
  }> {
    try {
      await this.initDB();
      
      const entries = await this.db.smartReplies.toArray();
      const now = Date.now();
      const expiredEntries = entries.filter(entry => entry.expiresAt <= now).length;
      
      return {
        totalEntries: entries.length,
        expiredEntries,
      };
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get smart reply cache stats', error);
      return { totalEntries: 0, expiredEntries: 0 };
    }
  }

  // Function Result Cache Methods

  /**
   * Get cached function result
   */
  async getCachedFunctionResult(cacheKey: string): Promise<CachedFunctionResult | null> {
    try {
      await this.initDB();
      
      const cached = await this.db.functionResults.get(cacheKey);
      
      if (!cached) {
        return null;
      }

      debugLogger.log('TranslationCache: Function result cache hit', cacheKey);
      return cached;
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get cached function result', error);
      return null;
    }
  }

  /**
   * Cache function result
   */
  async cacheFunctionResult(
    cacheKey: string,
    functionName: string,
    messageId: string,
    messageText: string,
    chatId: string,
    data: any
  ): Promise<void> {
    try {
      await this.initDB();

      const cachedFunctionResult: CachedFunctionResult = {
        cacheKey,
        functionName,
        messageId,
        messageText: messageText.substring(0, 200), // Limit text length to avoid storage issues
        chatId,
        data,
        timestamp: Date.now(),
        expiresAt: Date.now() + (this.config.cacheExpiryHours * 60 * 60 * 1000),
      };

      await this.db.functionResults.put(cachedFunctionResult);
      
      debugLogger.log('TranslationCache: Function result cached successfully', cacheKey);
      
      // Cleanup old entries in background
      this.cleanupExpiredFunctionResults();
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cache function result', error);
    }
  }

  /**
   * Delete a specific cached function result
   */
  async deleteCachedFunctionResult(cacheKey: string): Promise<void> {
    try {
      await this.initDB();
      await this.db.functionResults.delete(cacheKey);
      debugLogger.log('TranslationCache: Cached function result deleted', cacheKey);
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to delete cached function result', error);
    }
  }

  /**
   * Clear all function result cache
   */
  async clearFunctionResultCache(): Promise<void> {
    try {
      await this.initDB();
      await this.db.functionResults.clear();
      debugLogger.log('TranslationCache: All function result cache cleared');
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to clear function result cache', error);
    }
  }

  /**
   * Clean up expired function result entries
   */
  private async cleanupExpiredFunctionResults(): Promise<void> {
    try {
      const now = Date.now();
      const expiredCount = await this.db.functionResults
        .where('expiresAt')
        .below(now)
        .delete();
      
      if (expiredCount > 0) {
        debugLogger.log(`TranslationCache: Cleaned up ${expiredCount} expired function result entries`);
      }
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cleanup expired function results', error);
    }
  }

  /**
   * Get function result cache statistics
   */
  async getFunctionResultCacheStats(): Promise<{
    totalEntries: number;
    expiredEntries: number;
  }> {
    try {
      await this.initDB();

      const entries = await this.db.functionResults.toArray();
      const now = Date.now();
      const expiredEntries = entries.filter(entry => entry.expiresAt <= now).length;

      return {
        totalEntries: entries.length,
        expiredEntries,
      };
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get function result cache stats', error);
      return { totalEntries: 0, expiredEntries: 0 };
    }
  }

  /**
   * Get cached media URL for a message
   */
  async getCachedMediaUrl(messageId: string, serialized: string): Promise<string | null> {
    try {
      await this.initDB();

      const cached = await this.db.mediaUrls
        .where('serialized')
        .equals(serialized)
        .first();

      if (!cached) {
        debugLogger.log('TranslationCache: Media URL cache miss', messageId);
        return null;
      }

      // Check if cache is expired
      // if (cached.expiresAt < Date.now()) {
      //   debugLogger.log('TranslationCache: Cached media URL expired', messageId);
      //   await this.db.mediaUrls.delete(cached.serialized);
      //   return null;
      // }

      debugLogger.log('TranslationCache: Media URL cache hit', messageId);
      return cached.mediaUrl;
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get cached media URL', error);
      return null;
    }
  }

  /**
   * Cache media URL for a message
   */
  async cacheMediaUrl(
    messageId: string,
    serialized: string,
    mediaUrl: string,
    expiryHours: number = 24
  ): Promise<void> {
    try {
      await this.initDB();

      const cachedMediaUrl: CachedMediaUrl = {
        messageId,
        serialized,
        mediaUrl,
        timestamp: Date.now(),
        expiresAt: Date.now() + (expiryHours * 60 * 60 * 1000),
      };

      await this.db.mediaUrls.put(cachedMediaUrl);

      debugLogger.log('TranslationCache: Media URL cached successfully', messageId);

      // Cleanup old entries in background
      this.cleanupExpiredMediaUrls();
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cache media URL', error);
    }
  }

  /**
   * Delete cached media URL for a message
   */
  async deleteCachedMediaUrl(serialized: string): Promise<void> {
    try {
      await this.initDB();
      await this.db.mediaUrls.delete(serialized);
      debugLogger.log('TranslationCache: Cached media URL deleted', serialized);
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to delete cached media URL', error);
    }
  }

  /**
   * Clear all media URL cache
   */
  async clearMediaUrlCache(): Promise<void> {
    try {
      await this.initDB();
      await this.db.mediaUrls.clear();
      debugLogger.log('TranslationCache: All media URL cache cleared');
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to clear media URL cache', error);
    }
  }

  /**
   * Clean up expired media URL entries
   */
  private async cleanupExpiredMediaUrls(): Promise<void> {
    try {
      const now = Date.now();
      const expiredCount = await this.db.mediaUrls
        .where('expiresAt')
        .below(now)
        .delete();

      if (expiredCount > 0) {
        debugLogger.log(`TranslationCache: Cleaned up ${expiredCount} expired media URL entries`);
      }
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to cleanup expired media URLs', error);
    }
  }

  /**
   * Get media URL cache statistics
   */
  async getMediaUrlCacheStats(): Promise<{
    totalEntries: number;
    expiredEntries: number;
  }> {
    try {
      await this.initDB();

      const entries = await this.db.mediaUrls.toArray();
      const now = Date.now();
      const expiredEntries = entries.filter(entry => entry.expiresAt <= now).length;

      return {
        totalEntries: entries.length,
        expiredEntries,
      };
    } catch (error) {
      debugLogger.error('TranslationCache: Failed to get media URL cache stats', error);
      return { totalEntries: 0, expiredEntries: 0 };
    }
  }
}