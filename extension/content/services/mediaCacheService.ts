// Media Cache Service - Unified media downloading with caching support

import { ChatMessage, uploadMetadata } from '../../src/types/whatsapp';
import { debugLogger } from '../utils/debug';
import { Singleton } from '../utils/Singleton';
import { TranslationCacheService } from './TranslationCacheService';
import { WAProService } from './WAProService';
import { ApiProxyService } from './ApiProxyService';
import { MAX_FILE_BYTES } from '../../src/config/uploadLimits';

export interface MediaDownloadOptions {
  /** Return Blob URL (true) or base64 string (false) */
  blob?: boolean;
  /** Compress images before returning */
  imageCompress?: boolean;
  /** Use caption as fallback for failed downloads */
  caption?: boolean;
  /** Cache expiry time in hours (default: 24 hours) */
  cacheExpiryHours?: number;
  /** Upload the file only for this media session of the panel */
  session?: string;
}

export interface MediaDownloadResult {
  /** Media URL or base64 string */
  url: string;
  /** Whether result came from cache */
  fromCache: boolean;
  /** Download error if any */
  error?: string;
}

/**
 * Media Cache Service
 * Provides unified media downloading with automatic caching
 */
export class MediaCacheService extends Singleton<MediaCacheService> {
  private waProService: WAProService | undefined;
  private translationCacheService: TranslationCacheService;
  private apiProxyService: ApiProxyService;

  constructor() {
    super();
    this.translationCacheService = TranslationCacheService.getInstance();
    this.apiProxyService = ApiProxyService.getInstance();
  }

  public setWAProService(waProService: WAProService) {
    this.waProService = waProService;
    return this;
  }

  /**
   * Get cache key for a message
   * Uses filehash if available, otherwise falls back to message ID
   *
   * @param message - ChatMessage object
   * @returns Cache key string
   */
  private getCacheKey(message: ChatMessage): string {
    return message.filehash || message.id;
  }

  /**
   * Initialize required services
   */
  private async ensureServices(): Promise<void> {
    if (!this.waProService) {
      this.waProService = WAProService.getInstance();
    }

    if (!this.translationCacheService) {
      this.translationCacheService = TranslationCacheService.getInstance();
    }

    if (!this.apiProxyService) {
      this.apiProxyService = ApiProxyService.getInstance();
    }
  }

  /**
   * Download media with caching support
   * This is the main unified method for downloading media with automatic caching
   *
   * @param message - ChatMessage object containing media information
   * @param options - Download options
   * @returns Promise<MediaDownloadResult> - Download result with URL and cache status
   *
   * @example
   * // Basic usage
   * const result = await MediaCacheService.getInstance().downloadMedia(message);
   * console.log(result.url); // Blob URL or base64
   * console.log(result.fromCache); // true if from cache, false if downloaded
   *
   * @example
   * // With custom options
   * const result = await MediaCacheService.getInstance().downloadMedia(message, {
   *   blob: true,
   *   imageCompress: true,
   *   cacheExpiryHours: 48 // Cache for 48 hours
   * });
   */
  async downloadMedia(
    message: ChatMessage,
    options: MediaDownloadOptions = {}
  ): Promise<MediaDownloadResult> {
    const {
      blob = true,
      imageCompress = false,
      caption = false,
      cacheExpiryHours = 24,
      session
    } = options;

    try {
      await this.ensureServices();

      // Check cache first (R2 URL)
      const cachedR2Url = await this.translationCacheService.getCachedMediaUrl(
        this.getCacheKey(message),
        message.serialized
      );

      if (cachedR2Url) {
        debugLogger.log('MediaCacheService: R2 cache hit for message', message.id);

        // Return R2 URL directly (it's already a permanent URL)
        return {
          url: cachedR2Url,
          fromCache: true
        };
      }

      // The server does not take the file, so it is not fetched from WhatsApp.
      if ((message.filesize ?? 0) > MAX_FILE_BYTES) {
        return { url: caption ? (message.caption || '') : '', fromCache: false };
      }

      const { serialized: messageId, chatId, timestamp } = message;
      if (!(await this.apiProxyService!.mayUploadFile({ messageId, chatId, timestamp }))) {
        return { url: caption ? (message.caption || '') : '', fromCache: false };
      }

      // Cache miss - download media from WhatsApp
      debugLogger.log('MediaCacheService: Cache miss, downloading media', message.id);

      const mediaUrl = await this.waProService!.downloadMedia(
        message,
        blob,
        imageCompress,
        caption
      );

      if (!mediaUrl) {
        return {
          url: caption ? (message.caption || '') : '',
          fromCache: false
        };
      }

      // Upload to R2 using ApiProxyService
      try {
        const metadata = {
          messageId: message.serialized,
          type: message.type,
          mimetype: message.mimetype,
          chatId: message.chatId,
          caption: message.caption,
          filehash: message.filehash,
          timestamp: message.timestamp,
          session
        } as uploadMetadata

        const r2Url = await this.apiProxyService.updateToR2(metadata, mediaUrl);

        if (r2Url) {
          // Cache R2 URL for future use
          await this.translationCacheService.cacheMediaUrl(
            this.getCacheKey(message),
            message.serialized,
            r2Url,
            cacheExpiryHours
          );

          debugLogger.log('MediaCacheService: Media uploaded to R2 and cached', message.id, r2Url);

          return {
            url: r2Url,
            fromCache: false
          };
        }
      } catch (uploadError) {
        debugLogger.warn('MediaCacheService: Failed to upload to R2, using original URL', uploadError);
      }

      if (typeof mediaUrl === 'string' && mediaUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(mediaUrl);
        } catch (error) {
          debugLogger.warn('MediaCacheService: Failed to revoke blob URL after upload fallback', error);
        }
      }

      return {
        url: '',
        fromCache: false
      };

    } catch (error) {
      debugLogger.error('MediaCacheService: Error downloading media', error);

      // Return error result
      return {
        url: '',
        fromCache: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Clear cache for specific message
   *
   * @param messageId - Message ID to clear cache for
   * @param serialized - Serialized message ID
   */
  async clearMessageCache(messageId: string, serialized: string): Promise<void> {
    try {
      await this.ensureServices();
      await this.translationCacheService.deleteCachedMediaUrl(serialized);
      debugLogger.log('MediaCacheService: Cache cleared for message', messageId);
    } catch (error) {
      debugLogger.error('MediaCacheService: Failed to clear message cache', error);
    }
  }

  /**
   * Clear all media cache
   */
  async clearAllCache(): Promise<void> {
    try {
      await this.ensureServices();
      await this.translationCacheService.clearMediaUrlCache();
      debugLogger.log('MediaCacheService: All media cache cleared');
    } catch (error) {
      debugLogger.error('MediaCacheService: Failed to clear all cache', error);
    }
  }

  /**
   * Get cache statistics
   */
  async getCacheStats(): Promise<{
    totalEntries: number;
    expiredEntries: number;
  }> {
    try {
      await this.ensureServices();
      return await this.translationCacheService.getMediaUrlCacheStats();
    } catch (error) {
      debugLogger.error('MediaCacheService: Failed to get cache stats', error);
      return { totalEntries: 0, expiredEntries: 0 };
    }
  }

  /**
   * Check if message media is cached
   *
   * @param message - ChatMessage to check
   * @returns true if cached, false otherwise
   */
  async isCached(message: ChatMessage): Promise<boolean> {
    try {
      await this.ensureServices();
      const cached = await this.translationCacheService.getCachedMediaUrl(
        this.getCacheKey(message),
        message.serialized
      );
      return cached !== null;
    } catch (error) {
      debugLogger.error('MediaCacheService: Failed to check cache', error);
      return false;
    }
  }
}

// Export singleton instance getter
export const getMediaCacheService = () => MediaCacheService.getInstance();
