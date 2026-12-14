import { getDataProvider } from './dataProvider';
import { debugLogger } from '../utils/debug';
import { apiClient } from './apiClient';
import type { DbMedia } from '../types/whatsapp';
import type { MediaFilter } from './dataProviders/types';
import { authService } from './authService';
import { calculateFileChecksum, calculateChecksumFromArrayBuffer, getImageDimensions } from '../utils/common';

// Re-export DbMedia as MediaFile for backward compatibility
export type MediaFile = DbMedia;
export interface StoredMediaResult {
  file: MediaFile;
  isDuplicate: boolean;
}

export const mediaService = {
  async list(filter: MediaFilter = {}): Promise<MediaFile[]> {
    return getDataProvider().media.list(filter);
  },

  async get(id: string): Promise<MediaFile | null> {
    return getDataProvider().media.get(id);
  },

  async create(fileData: MediaFile): Promise<MediaFile> {
    return getDataProvider().media.create(fileData);
  },

  async update(id: string, updates: Partial<MediaFile>): Promise<MediaFile> {
    return getDataProvider().media.update(id, updates);
  },

  async delete(id: string): Promise<void> {
    return getDataProvider().media.delete(id);
  },

  async findByChecksum(checksum?: string | null): Promise<MediaFile | null> {
    if (!checksum) return null;
    const matches = await this.list({ checksum, limit: 1 });
    return matches[0] || null;
  },

  async upload(file: File, metadata?: Partial<MediaFile>): Promise<MediaFile> {
    // This would typically involve:
    // 1. Reading the file
    // 2. Generating a thumbnail for images/videos
    // 3. Storing the file locally or in cloud
    // 4. Creating a database record

    const reader = new FileReader();

    return new Promise((resolve, reject) => {
      reader.onload = async () => {
        try {
          const buffer = reader.result as ArrayBuffer;
          const checksum = await calculateChecksumFromArrayBuffer(buffer);

          if (checksum) {
            const existing = await mediaService.findByChecksum(checksum);
            if (existing) {
              if (metadata?.chatId || metadata?.messageId) {
                const needsUpdate =
                  (metadata.chatId && metadata.chatId !== existing.chatId) ||
                  (metadata.messageId && metadata.messageId !== existing.messageId);
                if (needsUpdate) {
                  const updated = await mediaService.update(existing.id, {
                    chatId: metadata.chatId ?? existing.chatId,
                    messageId: metadata.messageId ?? existing.messageId
                  });
                  resolve(updated);
                  return;
                }
              }
              resolve(existing);
              return;
            }
          }

          // For now, we'll simulate the upload process
          // In a real implementation, you would:
          // - Save the file to disk or upload to cloud storage
          // - Generate thumbnails for images/videos
          // - Extract metadata

          const mediaFile: MediaFile = {
            id: authService.generateUniqueId('media'),
            name: metadata?.name || file.name,
            originalName: file.name,
            type: this.getMediaType(file.type),
            size: file.size,
            url: URL.createObjectURL(file), // temporary URL for preview
            localPath: "",
            mimeType: file.type,
            chatId: metadata?.chatId,
            messageId: metadata?.messageId,
            width: 0,
            height: 0,
            duration: 0, // for video/audio
            tags: [],
            description: "",
            usedCount: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
            thumbnailUrl: "",
            version: 1,
            checksum
          };

          // Try to extract image dimensions
          if (mediaFile.type === 'image') {
            const dimensions = await getImageDimensions(file);
            mediaFile.width = dimensions.width;
            mediaFile.height = dimensions.height;
          }

          const createdFile = await this.create(mediaFile);
          resolve(createdFile);
        } catch (error) {
          reject(error);
        }
      };

      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsArrayBuffer(file);
    });
  },

  async incrementUsageCount(id: string): Promise<void> {
    const mediaFile = await this.get(id);
    if (mediaFile) {
      await this.update(id, {
        usedCount: (mediaFile.usedCount || 0) + 1
      });
    }
  },

  async search(query: string, filter: MediaFilter = {}): Promise<MediaFile[]> {
    return this.list({
      ...filter,
      search: query
    });
  },

  async getStats(): Promise<{
    totalFiles: number;
    totalSize: number;
    typeDistribution: Record<string, number>;
    recentlyUsed: number;
  }> {
    const allFiles = await this.list();

    const stats = {
      totalFiles: allFiles.length,
      totalSize: allFiles.reduce((sum, file) => sum + file.size, 0),
      typeDistribution: allFiles.reduce((dist, file) => {
        dist[file.type] = (dist[file.type] || 0) + 1;
        return dist;
      }, {} as Record<string, number>),
      recentlyUsed: allFiles.filter(file => {
        const lastUsed = new Date(file.updatedAt);
        const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        return lastUsed > weekAgo;
      }).length
    };

    return stats;
  },

  getMediaType(mimeType: string): DbMedia['type'] {
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType.includes('pdf') || mimeType.includes('document')) return 'document';
    return 'other';
  },

  
};

/**
 * Public media upload utility functions
 * Abstracted from BulkMessage component for reuse across the application
 */

/**
 * Upload media files to server and return media information
 * This is the first step in the two-step upload process
 * @param mediaArray - Array of media objects with base64 data
 * @returns Promise<MediaFile[]> - Array of uploaded media information
 */
export async function uploadMediaFiles(media: { data: string; type: string; name: string; size?: number; checksum?: string; chatId?: string; messageId?: string }): Promise<MediaFile> {
  try {
      // Convert base64 to blob without using fetch (avoids CSP issues)
      const base64Data = media.data.includes(',') ? media.data.split(',')[1] : media.data;
      const byteCharacters = atob(base64Data);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: media.type });
      const file = new File([blob], media.name, { type: media.type });

      const checksum = media.checksum || await calculateFileChecksum(file);

      // if (checksum) {
      //   const existing = await mediaService.findByChecksum(checksum);
      //   if (existing) {
      //     return existing;
      //   }
      // }

      let derivedDimensions: { width: number; height: number } | undefined;
      if (media.type.startsWith('image/')) {
        try {
          derivedDimensions = await getImageDimensions(file);
        } catch (dimensionError) {
          debugLogger.warn('Failed to read image dimensions', dimensionError);
        }
      }

      // Create FormData for upload
      const formData = new FormData();
      formData.append('file', file);

      // Upload to server
      const uploadResponse = await apiClient.request('/upload', {
        method: 'POST',
        body: formData
      });

      // Extract media information from server response
      const mediaInfo = uploadResponse.data as any;

      // Transform to MediaFile format
      const mediaFile: MediaFile = {
        id: mediaInfo.id || crypto.randomUUID(),
        name: mediaInfo.name || media.name,
        originalName: media.name,
        type: mediaService.getMediaType(media.type),
        size: mediaInfo.size || media.size || file.size,
        url: mediaInfo.fileUrl || media.data,
        localPath: mediaInfo.localPath || "",
        mimeType: media.type,
        chatId: mediaInfo.chatId || media.chatId,
        messageId: mediaInfo.messageId || media.messageId,
        width: mediaInfo.width || derivedDimensions?.width || 0,
        height: mediaInfo.height || derivedDimensions?.height || 0,
        duration: mediaInfo.duration || 0,
        tags: mediaInfo.tags || [],
        description: mediaInfo.description || "",
        usedCount: 0,
        createdAt: new Date(mediaInfo.createdAt || Date.now()),
        updatedAt: new Date(mediaInfo.updatedAt || Date.now()),
        thumbnailUrl: mediaInfo.thumbnailUrl || "",
        version: 1,
        checksum
      };

      return mediaFile;
    } catch (error) {
      debugLogger.error('Failed to upload media file:', media.name, error);
      throw new Error(`Failed to upload ${media.name}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Store uploaded media information in local database
 * This is the second step in the two-step upload process
 * @param mediaFiles - Array of media files to store
 * @param metadata - Optional additional metadata for each file
 * @returns Promise<MediaFile[]> - Array of stored media files
 */
export async function storeMediaInLibrary(
  mediaFile: MediaFile,
  metadata?: Partial<MediaFile>
): Promise<MediaFile> {
  try {
      const fileMetadata = metadata || {};
      if (mediaFile.checksum) {
        const existing = await mediaService.findByChecksum(mediaFile.checksum);
        if (existing) {
          const needsMetadataUpdate = (fileMetadata.chatId && fileMetadata.chatId !== existing.chatId) ||
            (fileMetadata.messageId && fileMetadata.messageId !== existing.messageId);
          if (needsMetadataUpdate) {
            return mediaService.update(existing.id, {
              chatId: fileMetadata.chatId ?? existing.chatId,
              messageId: fileMetadata.messageId ?? existing.messageId
            });
          }
          return existing;
        }
      }

      // Prepare media data for storage
      const mediaData: MediaFile = {
        ...mediaFile,
        ...fileMetadata,
        id: mediaFile.id, // Preserve original ID from upload
        createdAt: new Date(mediaFile.createdAt),
        updatedAt: new Date(),
      };

      // Store in local database using mediaService
      const storedFile = await mediaService.create(mediaData);
      return storedFile;
    } catch (error) {
      debugLogger.error('Failed to store media file in library:', mediaFile.name, error);
      throw new Error(`Failed to store ${mediaFile.name} in library: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Complete two-step media upload process: upload to server, then store in local database
 * @param mediaArray - Array of media objects with base64 data
 * @param metadata - Optional additional metadata for each file
 * @returns Promise<MediaFile[]> - Array of uploaded and stored media files
 */
export async function uploadAndStoreMedia(
  mediaArray: Array<{ data: string; type: string; name: string; size?: number; checksum?: string; chatId?: string; messageId?: string }>,
  metadata?: Partial<MediaFile> | Array<Partial<MediaFile>>
): Promise<StoredMediaResult[]> {
  try {
    const storedFiles: StoredMediaResult[] = [];
    // Step 1: Upload files to server
    for (let i = 0; i < mediaArray.length; i++) {
      const media = mediaArray[i];
      const metadataForFile = Array.isArray(metadata) ? metadata[i] : metadata;
      if (media.checksum) {
        const existing = await mediaService.findByChecksum(media.checksum);
        if (existing) {
          let resolvedExisting = existing;
          const needsMetadataUpdate = metadataForFile && (
            (metadataForFile.chatId && metadataForFile.chatId !== existing.chatId) ||
            (metadataForFile.messageId && metadataForFile.messageId !== existing.messageId)
          );
          if (needsMetadataUpdate) {
            resolvedExisting = await mediaService.update(existing.id, {
              chatId: metadataForFile.chatId ?? existing.chatId,
              messageId: metadataForFile.messageId ?? existing.messageId
            });
          }
          storedFiles.push({ file: resolvedExisting, isDuplicate: true });
          continue;
        }
      }
      const uploadedFile = await uploadMediaFiles(media);
      // Step 2: Store in local database
      const storedFile = await storeMediaInLibrary(uploadedFile, metadataForFile);  
      storedFiles.push({ file: storedFile, isDuplicate: false });
    }

    return storedFiles;
  } catch (error) {
    debugLogger.error('Failed to complete media upload and storage:', error);
    throw error;
  }
}

/**
 * Process File objects for upload (converting to base64 format first)
 * @param files - File objects from file input
 * @returns Promise<Array<{ data: string; type: string; name: string; size?: number }>>
 */
export async function processFilesForUpload(files: FileList | File[]): Promise<Array<{ data: string; type: string; name: string; size?: number }>> {
  const fileArray = Array.from(files);
  const processedFiles: Array<{ data: string; type: string; name: string; size?: number; checksum?: string }> = [];

  for (const file of fileArray) {
    try {
      // Validate file type
      const isValidType = file.type.match(/^(image|video|audio)/) || file.type === 'application/pdf';
      if (!isValidType) {
        debugLogger.warn(`Skipping invalid file type: ${file.type}`);
        continue;
      }

      // Convert file to base64
      const base64Data = await fileToBase64(file);
      const checksum = await calculateFileChecksum(file);

      processedFiles.push({
        data: base64Data,
        type: file.type,
        name: file.name,
        size: file.size,
        checksum
      });
    } catch (error) {
      debugLogger.error('Failed to process file:', file.name, error);
      throw new Error(`Failed to process ${file.name}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  return processedFiles;
}

/**
 * Convert File to base64 string
 * @param file - File object
 * @returns Promise<string> - Base64 representation of the file
 */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // Remove data URL prefix to get pure base64
      //const base64 = result.split(',')[1];
      resolve(result); // Keep full data URL for upload
    };
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsDataURL(file);
  });
}
