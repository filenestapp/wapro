import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';

/**
 * Media attachment data structure
 */
export interface MediaAttachment {
  /** Attachment file name */
  name: string;
  /** Base64-encoded data or data URL */
  data: string;
  /** MIME type of the attachment */
  type: string;
}

/**
 * Media element type
 */
export type MediaType = 'img' | 'video' | 'audio';

/**
 * Media extraction options
 */
export interface MediaExtractionOptions {
  /** Whether to skip data URLs (already base64) */
  skipDataUrls?: boolean;
  /** Whether to include remote media only */
  remoteOnly?: boolean;
  /** Maximum file size in bytes (0 = no limit) */
  maxSize?: number;
}

/**
 * MediaAttachmentExtractor - Extracts and processes media attachments from WhatsApp messages

Handles images, videos, and audio with download, base64 conversion, and file naming.
 */
export class MediaAttachmentExtractor extends Singleton<MediaAttachmentExtractor> {
  constructor() {
    super();
  }

  /**
   * Extract all media attachments from a message element
   *
   * @param messageElement - The message element to extract from
   * @param options - Optional extraction configuration
   * @returns Array of media attachments
   */
  async extractAttachments(
    messageElement: HTMLElement,
    options?: MediaExtractionOptions
  ): Promise<MediaAttachment[]> {
    const attachments: MediaAttachment[] = [];

    // Find all media elements
    const mediaElements = messageElement.querySelectorAll('img[src], video[src], audio[src]');
    debugLogger.log(`[MediaAttachmentExtractor] Found ${mediaElements.length} media elements`);

    for (const mediaElement of mediaElements) {
      try {
        const src = (mediaElement as HTMLImageElement | HTMLVideoElement | HTMLAudioElement).src;

        if (!src) {
          continue;
        }

        // Handle already base64-encoded data URLs
        if (src.startsWith('data:')) {
          if (options?.skipDataUrls) {
            debugLogger.log('[MediaAttachmentExtractor] Skipping data URL');
            continue;
          }

          const attachment = this.createDataUrlAttachment(src, mediaElement.tagName.toLowerCase() as MediaType);
          if (attachment) {
            attachments.push(attachment);
          }
          continue;
        }

        // Handle remote media URLs
        if (!options?.remoteOnly && !src.startsWith('data:')) {
          const attachment = await this.createRemoteAttachment(
            src,
            mediaElement.tagName.toLowerCase() as MediaType,
            options?.maxSize || 10 * 1024 * 1024 // Default 10MB limit
          );
          if (attachment) {
            attachments.push(attachment);
          }
        }
      } catch (error) {
        debugLogger.warn('[MediaAttachmentExtractor] Failed to process media element:', error);
      }
    }

    debugLogger.log(`[MediaAttachmentExtractor] Extracted ${attachments.length} attachments`);
    return attachments;
  }

  /**
   * Download media from URL and convert to base64
   *
   * Checks file size before downloading to avoid wasting bandwidth on large files.
   *
   * @param url - The URL of the media file
   * @param maxSize - Optional maximum file size in bytes (default: 10MB)
   * @returns Base64-encoded data or null if download fails
   */
  async downloadMedia(url: string, maxSize: number = 10 * 1024 * 1024): Promise<string | null> {
    try {
      // First, try to get Content-Length with HEAD request to avoid downloading large files
      try {
        const headResponse = await fetch(url, { method: 'HEAD' });
        if (headResponse.ok) {
          const contentLength = headResponse.headers.get('Content-Length');
          if (contentLength) {
            const size = parseInt(contentLength, 10);
            if (size > maxSize) {
              debugLogger.warn(`[MediaAttachmentExtractor] Media too large (Content-Length): ${size} bytes > ${maxSize} bytes`);
              return null;
            }
            debugLogger.log(`[MediaAttachmentExtractor] Media size OK (Content-Length): ${size} bytes`);
          }
        }
      } catch (headError) {
        // HEAD request failed, proceed with download (server might not support HEAD)
        debugLogger.log('[MediaAttachmentExtractor] HEAD request failed, proceeding with download');
      }

      // Download the media
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const blob = await response.blob();

      // Double-check file size after download
      if (blob.size > maxSize) {
        debugLogger.warn(`[MediaAttachmentExtractor] Media too large (actual): ${blob.size} bytes > ${maxSize} bytes`);
        return null;
      }

      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = () => {
          debugLogger.error('[MediaAttachmentExtractor] FileReader error');
          resolve(null);
        };
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      debugLogger.warn('[MediaAttachmentExtractor] Failed to download media:', url, error);
      return null;
    }
  }

  /**
   * Generate filename for media attachment
   *
   * @param url - Optional URL for extension extraction
   * @param mediaType - Type of media (img, video, audio)
   * @returns Generated filename
   */
  generateFileName(url: string, mediaType: MediaType): string {
    const timestamp = new Date().toISOString().slice(0, 19).replace(/[:.]/g, '-');
    const extension = this.getFileExtension(url, mediaType);
    return `whatsapp-${mediaType}-${timestamp}.${extension}`;
  }

  /**
   * Get MIME type for media element
   *
   * @param url - Optional URL for type detection
   * @param mediaType - Type of media element
   * @returns MIME type string
   */
  getMediaType(_url: string, mediaType: MediaType): string {
    switch (mediaType.toLowerCase()) {
      case 'img':
        return 'image/jpeg';
      case 'video':
        return 'video/mp4';
      case 'audio':
        return 'audio/mpeg';
      default:
        return 'application/octet-stream';
    }
  }

  /**
   * Create attachment from remote URL
   *
   * @param src - The source URL
   * @param mediaType - Type of media
   * @param maxSize - Maximum file size in bytes (default: 10MB)
   * @returns Media attachment or null if failed
   */
  private async createRemoteAttachment(
    src: string,
    mediaType: MediaType,
    maxSize: number = 10 * 1024 * 1024
  ): Promise<MediaAttachment | null> {
    // Pass maxSize to downloadMedia to check before downloading
    const mediaData = await this.downloadMedia(src, maxSize);

    if (!mediaData) {
      return null;
    }

    return {
      name: this.generateFileName(src, mediaType),
      data: mediaData,
      type: this.getMediaType(src, mediaType)
    };
  }

  /**
   * Create attachment from data URL
   *
   * @param dataUrl - The base64 data URL
   * @param mediaType - Type of media
   * @returns Media attachment
   */
  private createDataUrlAttachment(dataUrl: string, mediaType: MediaType): MediaAttachment {
    return {
      name: this.generateFileName('', mediaType),
      data: dataUrl,
      type: this.getMediaTypeFromDataUrl(dataUrl)
    };
  }

  /**
   * Get file extension from URL or media type
   *
   * @param url - Optional URL to extract extension from
   * @param mediaType - Type of media element
   * @returns File extension without dot
   */
  private getFileExtension(url: string, mediaType: MediaType): string {
    if (url) {
      const urlParts = url.split('.');
      const ext = urlParts[urlParts.length - 1].split('?')[0];
      if (ext && ext.length <= 4 && ext.length >= 2) {
        return ext;
      }
    }

    // Fallback to default extensions based on media type
    switch (mediaType.toLowerCase()) {
      case 'img': return 'jpg';
      case 'video': return 'mp4';
      case 'audio': return 'mp3';
      default: return 'bin';
    }
  }

  /**
   * Extract MIME type from data URL
   *
   * @param dataUrl - The base64 data URL
   * @returns MIME type string
   */
  private getMediaTypeFromDataUrl(dataUrl: string): string {
    const matches = dataUrl.match(/^data:([^;]+);base64,/);
    return matches ? matches[1] : 'application/octet-stream';
  }

  /**
   * Validate if attachment is within size limits
   *
   * @param attachment - The attachment to validate
   * @param maxSize - Maximum size in bytes
   * @returns Whether attachment is valid
   */
  validateAttachmentSize(attachment: MediaAttachment, maxSize: number): boolean {
    if (attachment.data.startsWith('data:')) {
      const base64Length = attachment.data.length - (attachment.data.indexOf(',') + 1);
      const approximateSize = base64Length * 0.75;
      return approximateSize <= maxSize;
    }
    return true;
  }

  /**
   * Get human-readable size string
   *
   * @param attachment - The attachment
   * @returns Formatted size string (e.g., "1.5 MB")
   */
  getAttachmentSize(attachment: MediaAttachment): string {
    if (attachment.data.startsWith('data:')) {
      const base64Length = attachment.data.length - (attachment.data.indexOf(',') + 1);
      const bytes = Math.round(base64Length * 0.75);
      return this.formatBytes(bytes);
    }
    return 'Unknown';
  }

  /**
   * Format bytes to human-readable string
   *
   * @param bytes - Size in bytes
   * @returns Formatted string
   */
  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 Bytes';

    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));

    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
  }
}
