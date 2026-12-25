import { getDataProvider } from './dataProvider';
import { MediaListedError } from './dataProviders/localProvider';
import { debugLogger } from '../utils/debug';
import { t } from '../utils/translation';
import { APIError, apiClient } from './apiClient';
import type { DbMedia } from '../types/whatsapp';
import type { MediaFilter } from './dataProviders/types';
import { authService } from './authService';
import { isCloudSyncTurnedOn } from './syncTimeManager';
import { MAX_FILE_BYTES, STORAGE_CHANGED_EVENT } from '../config/uploadLimits';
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
    await getDataProvider().media.delete(id);
    window.dispatchEvent(new Event(STORAGE_CHANGED_EVENT));
  },

  async findByChecksum(checksum?: string | null): Promise<MediaFile | null> {
    if (!checksum) return null;
    const matches = await this.list({ checksum, limit: 1 });
    return matches.find(file => file.checksum === checksum) ?? null;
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
    if (isDocument(mimeType)) return 'document';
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
  const session = mediaSession();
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

      if (file.size > MAX_FILE_BYTES) throw Object.assign(new Error('The file is too large'), { code: 'FILE_TOO_LARGE' });

      const checksum = media.checksum || await calculateFileChecksum(file);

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
      assertSession(session);
      const uploadResponse = await apiClient.request<Partial<Omit<MediaFile, 'id'>> & {
        fileUrl?: string; fileSize?: number;
      }>('/upload', {
        method: 'POST',
        body: formData
      });

      window.dispatchEvent(new Event(STORAGE_CHANGED_EVENT));
      assertSession(session);
      const mediaInfo = uploadResponse.data;
      if (typeof mediaInfo?.fileUrl !== 'string' || !mediaInfo.fileUrl.trim()) {
        throw new Error('Missing file URL in upload response');
      }

      // Transform to MediaFile format
      const mediaFile: MediaFile = {
        // The upload row has a numeric key. The media API and local library share a separate string ID.
        id: authService.generateUniqueId('media'),
        name: mediaInfo.name || media.name,
        originalName: media.name,
        type: mediaService.getMediaType(media.type),
        size: mediaInfo.fileSize ?? mediaInfo.size ?? media.size ?? file.size,
        url: mediaInfo.fileUrl,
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
      const code = (error as { code?: unknown })?.code;
      if (code === 'STORAGE_LIMIT_REACHED') window.dispatchEvent(new Event(STORAGE_CHANGED_EVENT));
      throw Object.assign(new Error(`Failed to upload ${media.name}: ${error instanceof Error ? error.message : 'Unknown error'}`),
        { code });
    }
}

// Recheck the owner after asynchronous file reads and network requests.
export function mediaSession(): string {
  const { userAuth, userId } = authService.getState();
  return JSON.stringify([authService.getSessionGeneration(), userAuth?.tenant?.id, userId]);
}

function assertSession(session: string) {
  if (session !== mediaSession()) throw new Error('Media session changed');
}

/**
 * Whether files may go to the cloud storage. With Cloud Sync turned off their entries in the media library would not
 * reach the server, and nobody could free their storage. The server answers for a visitor.
 */
export async function mayUploadFiles(): Promise<boolean> {
  return !authService.isAuthenticated() || (authService.isNumberConfirmed() && isCloudSyncTurnedOn());
}

/** Stops an upload that has to wait, and names what the person can do. */
export async function assertMayUpload(): Promise<void> {
  if (await mayUploadFiles()) return;
  if (authService.isNumberConfirmed()) throw new APIError('Cloud Sync is turned off', 403, 'CLOUD_SYNC_OFF', undefined, false);
  throw new APIError(t('numberNotConnected'), 403, 'NUMBER_NOT_CONFIRMED', undefined, false);
}

async function persistMedia(
  file: MediaFile, metadata: Partial<MediaFile> | undefined, session: string
): Promise<StoredMediaResult> {
  assertSession(session);
  let existing = await mediaService.findByChecksum(file.checksum);
  assertSession(session);
  if (!existing) {
    try {
      const created = await mediaService.create({
        ...file, ...metadata, id: file.id,
        createdAt: new Date(file.createdAt), updatedAt: new Date()
      });
      assertSession(session);
      return { file: created, isDuplicate: false };
    } catch (error) {
      if (!(error instanceof MediaListedError)) throw error;
      assertSession(session);
      existing = error.entry;
    }
  }
  // Another device may have deleted the file or its entry since. The change brings both back on the server, now or
  // with the next sync. For that it has to count as one, also with the same link. A saved name, description and tags stay.
  const updated = await mediaService.update(existing.id, {
    url: file.url,
    updatedAt: new Date(),
    chatId: metadata?.chatId ?? existing.chatId,
    messageId: metadata?.messageId ?? existing.messageId
  });
  assertSession(session);
  return { file: updated, isDuplicate: true };
}

export async function storeMediaInLibrary(
  mediaFile: MediaFile, metadata?: Partial<MediaFile>
): Promise<MediaFile> {
  return (await persistMedia(mediaFile, metadata, mediaSession())).file;
}

type PreparedMedia = Parameters<typeof uploadMediaFiles>[0];
const pendingUploads = new Map<string, Promise<StoredMediaResult>>();

async function uploadOne(media: PreparedMedia, metadata: Partial<MediaFile> | undefined, session: string) {
  await assertMayUpload();
  assertSession(session);
  // Also for a file in the local library: only the server knows whether it still has it. It stores it once.
  const uploaded = await uploadMediaFiles(media);
  return persistMedia(uploaded, metadata, session);
}

export async function uploadAndStoreMedia(
  mediaArray: PreparedMedia[],
  metadata?: Partial<MediaFile> | Array<Partial<MediaFile>>
): Promise<StoredMediaResult[]> {
  const session = mediaSession();
  const results: StoredMediaResult[] = [];
  for (const [index, media] of mediaArray.entries()) {
    assertSession(session);
    const info = Array.isArray(metadata) ? metadata[index] : metadata;
    const key = media.checksum && session + ':' + media.checksum;
    const pending = key && pendingUploads.get(key);
    if (pending) {
      const { file } = await pending;
      assertSession(session);
      results.push({ file, isDuplicate: true });
      continue;
    }
    const upload = uploadOne(media, info, session);
    if (key) pendingUploads.set(key, upload);
    try {
      results.push(await upload);
    } finally {
      if (key) pendingUploads.delete(key);
    }
  }
  return results;
}

export const mediaAccept = 'image/*,video/*,audio/*,.pdf,.txt,.doc,.docx';

function isDocument(type: string) {
  return ['application/pdf', 'text/plain', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(type);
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
      const isValidType = /^(image|video|audio)\//.test(file.type) || isDocument(file.type);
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
