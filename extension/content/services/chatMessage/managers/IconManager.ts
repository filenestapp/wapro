import { debugLogger } from '../../../utils/debug';
import { Singleton } from '../../../utils/Singleton';

/**
 * Cache entry with timestamp for TTL tracking
 */
interface CacheEntry {
  content: string;
  timestamp: number;
}

/**
 * IconManager - Manages SVG icon loading and caching
 */
export class IconManager extends Singleton<IconManager> {
  private cache: Map<string, CacheEntry> = new Map();
  private readonly CACHE_TTL = 5 * 60 * 1000; // 5 minutes
  private readonly MAX_CACHE_SIZE = 50; // Maximum number of icons to cache

  constructor() {
    super();
  }

  /**
   * Load SVG icon from assets with caching
   */
  async loadSVGIcon(iconName: string): Promise<string> {
    // Check cache first with TTL validation
    const cachedEntry = this.cache.get(iconName);
    if (cachedEntry) {
      const now = Date.now();
      if (now - cachedEntry.timestamp < this.CACHE_TTL) {
        debugLogger.log(`Icon loaded from cache: ${iconName}`);
        return cachedEntry.content;
      } else {
        // Cache expired
        this.cache.delete(iconName);
        debugLogger.log(`Icon cache expired: ${iconName}`);
      }
    }

    try {
      const iconPath = chrome.runtime.getURL(`assets/functions/${iconName}.svg`);
      const response = await fetch(iconPath);
      if (response.ok) {
        const svgContent = await response.text();
        // Cache the SVG content with timestamp
        this.cache.set(iconName, {
          content: svgContent,
          timestamp: Date.now()
        });
        // Enforce cache size limit
        this.enforceCacheSizeLimit();
        debugLogger.log(`Icon loaded and cached: ${iconName}`);
        return svgContent;
      }
    } catch (error) {
      debugLogger.warn(`Failed to load SVG icon: ${iconName}`, error);
    }

    // Fallback to settings icon for unknown functions
    const fallbackName = 'settings';
    const fallbackEntry = this.cache.get(fallbackName);
    if (iconName !== fallbackName && fallbackEntry) {
      const now = Date.now();
      if (now - fallbackEntry.timestamp < this.CACHE_TTL) {
        return fallbackEntry.content;
      }
    }

    try {
      const fallbackPath = chrome.runtime.getURL('assets/functions/settings.svg');
      const response = await fetch(fallbackPath);
      if (response.ok) {
        const svgContent = await response.text();
        // Cache the fallback SVG content with timestamp
        this.cache.set(fallbackName, {
          content: svgContent,
          timestamp: Date.now()
        });
        return svgContent;
      }
    } catch (fallbackError) {
      debugLogger.warn('Failed to load fallback icon', fallbackError);
    }

    // Ultimate fallback - hardcoded SVG
    const hardcodedSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/></svg>';
    this.cache.set(iconName, {
      content: hardcodedSvg,
      timestamp: Date.now()
    });
    return hardcodedSvg;
  }

  /**
   * Set consistent SVG dimensions for button icons
   */
  setSVGDimensions(element: HTMLElement, width: string = '14', height: string = '14'): void {
    const svg = element.querySelector('svg');
    if (svg) {
      svg.setAttribute('width', width);
      svg.setAttribute('height', height);
    }
  }

  /**
   * Clear expired cache entries based on TTL
   */
  clearExpiredCache(): void {
    const now = Date.now();
    const keysToDelete: string[] = [];

    for (const [key, entry] of this.cache.entries()) {
      if (now - entry.timestamp >= this.CACHE_TTL) {
        keysToDelete.push(key);
      }
    }

    keysToDelete.forEach(key => this.cache.delete(key));

    if (keysToDelete.length > 0) {
      debugLogger.log(`Cleared ${keysToDelete.length} expired cache entries`);
    }
  }

  /**
   * Enforce maximum cache size by removing oldest entries
   */
  private enforceCacheSizeLimit(): void {
    if (this.cache.size > this.MAX_CACHE_SIZE) {
      // Sort entries by timestamp and remove oldest
      const entries = Array.from(this.cache.entries())
        .sort((a, b) => a[1].timestamp - b[1].timestamp);

      const toRemove = this.cache.size - this.MAX_CACHE_SIZE;
      for (let i = 0; i < toRemove; i++) {
        this.cache.delete(entries[i][0]);
      }

      debugLogger.log(`Cache size limit enforced: removed ${toRemove} oldest entries`);
    }
  }

  /**
   * Clear all cache
   */
  clearCache(): void {
    this.cache.clear();
    debugLogger.log('Icon cache cleared');
  }

  /**
   * Get cache size
   */
  getCacheSize(): number {
    return this.cache.size;
  }

  /**
   * Get cache statistics for monitoring
   */
  getCacheStats(): { size: number; expiredCount: number; ttl: number } {
    const now = Date.now();
    let expiredCount = 0;

    for (const entry of this.cache.values()) {
      if (now - entry.timestamp >= this.CACHE_TTL) {
        expiredCount++;
      }
    }

    return {
      size: this.cache.size,
      expiredCount,
      ttl: this.CACHE_TTL
    };
  }

  /**
   * Cleanup method for extension unload
   */
  cleanup(): void {
    this.clearCache();
    debugLogger.log('[IconManager] Cleanup completed');
  }
}
