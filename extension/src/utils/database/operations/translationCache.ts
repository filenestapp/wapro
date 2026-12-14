import { MD5 } from 'crypto-js';
import { debugLogger } from '../../../utils/debug';
import type { DbTranslationCache } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createTranslationCacheOps = ({ db, log }: Deps) => ({
  generateTranslationCacheKey(text: string, targetLanguage: string): string {
    const md5Key = MD5(`${text.trim()}`).toString();
    return `${md5Key}_${targetLanguage}`;
  },

  async getTranslationCache(text: string, targetLanguage: string): Promise<DbTranslationCache | null> {
    try {
      const cacheKey = this.generateTranslationCacheKey(text, targetLanguage);
      const cached = await db.translationCache.get(cacheKey);

      if (!cached) {
        return null;
      }

      if (Date.now() > cached.expiresAt) {
        await this.deleteTranslationCache(cacheKey);
        return null;
      }

      return cached;
    } catch (error: any) {
      debugLogger.error('Failed to get translation cache:', error);
      return null;
    }
  },

  async setTranslationCache(
    text: string,
    targetLanguage: string,
    translatedText: string,
    sourceLanguage?: string,
    confidence?: number
  ): Promise<boolean> {
    try {
      const cacheKey = this.generateTranslationCacheKey(text, targetLanguage);
      const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;

      const cacheEntry: DbTranslationCache = {
        cacheKey,
        text: text.trim(),
        targetLanguage,
        translatedText,
        sourceLanguage,
        confidence,
        timestamp: Date.now(),
        expiresAt,
      };

      await db.translationCache.put(cacheEntry);
      this.cleanupExpiredTranslations().catch(err => debugLogger.error('Failed to cleanup expired translations:', err));

      return true;
    } catch (error: any) {
      debugLogger.error('Failed to set translation cache:', error);
      return false;
    }
  },

  async deleteTranslationCache(cacheKey: string): Promise<boolean> {
    try {
      await db.translationCache.delete(cacheKey);
      return true;
    } catch (error: any) {
      debugLogger.error('Failed to delete translation cache:', error);
      return false;
    }
  },

  async clearTranslationCache(): Promise<boolean> {
    try {
      await db.translationCache.clear();
      await log('info', 'Translation cache cleared');
      return true;
    } catch (error: any) {
      await log('error', 'Failed to clear translation cache', { error: error.message });
      return false;
    }
  },

  async cleanupExpiredTranslations(): Promise<number> {
    try {
      const now = Date.now();
      const expiredEntries = await db.translationCache.where('expiresAt').belowOrEqual(now).toArray();

      if (expiredEntries.length > 0) {
        const expiredKeys = expiredEntries.map(entry => entry.cacheKey);
        await db.translationCache.bulkDelete(expiredKeys);
        debugLogger.log(`Cleaned up ${expiredEntries.length} expired translation cache entries`);
        return expiredEntries.length;
      }

      return 0;
    } catch (error: any) {
      debugLogger.error('Failed to cleanup expired translations:', error);
      return 0;
    }
  },

  async getTranslationCacheStats(): Promise<{
    totalEntries: number;
    expiredEntries: number;
  }> {
    try {
      const entries = await db.translationCache.toArray();
      const now = Date.now();
      const expiredEntries = entries.filter(entry => entry.expiresAt <= now).length;

      return {
        totalEntries: entries.length,
        expiredEntries,
      };
    } catch (error: any) {
      debugLogger.error('Failed to get translation cache stats:', error);
      return { totalEntries: 0, expiredEntries: 0 };
    }
  },
});

// Export type for IDE support
export type TranslationCacheOps = ReturnType<typeof createTranslationCacheOps>;
