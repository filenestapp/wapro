import { authService } from '../../../services/authService';
import type { DbMedia } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type MediaFilter = {
  search?: string;
  type?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  checksum?: string;
  chatId?: string;
  messageId?: string;
};

type Deps = { db: WAProDatabase; log: LogFn };

export const createMediaOps = ({ db, log }: Deps) => ({
  async getMedia(filter: MediaFilter = {}): Promise<DbMedia[]> {
    try {
      let query = db.media.toCollection();

      if (filter.type && filter.type !== 'all') {
        query = query.filter(media => media.type === filter.type);
      }

      if (filter.chatId) {
        query = query.filter(media => media.chatId === filter.chatId);
      }

      if (filter.messageId) {
        query = query.filter(media => media.messageId === filter.messageId);
      }

      if (filter.checksum) {
        query = query.filter(media => media.checksum === filter.checksum);
      }

      if (filter.search) {
        const searchTerm = filter.search.toLowerCase();
        query = query.filter(media => {
          const nameMatch = media.name?.toLowerCase().includes(searchTerm);
          const originalNameMatch = media.originalName?.toLowerCase().includes(searchTerm);
          const tagMatch = media.tags?.some(tag => tag.toLowerCase().includes(searchTerm));
          const descMatch = media.description?.toLowerCase().includes(searchTerm);
          const chatMatch = media.chatId?.toLowerCase().includes(searchTerm);
          const messageMatch = media.messageId?.toLowerCase().includes(searchTerm);

          return !!(nameMatch || originalNameMatch || tagMatch || descMatch || chatMatch || messageMatch);
        });
      }

      let results = await query.toArray();

      if (filter.sortBy) {
        results.sort((a, b) => {
          let aValue: any = a[filter.sortBy as keyof DbMedia];
          let bValue: any = b[filter.sortBy as keyof DbMedia];

          if (filter.sortBy === 'createdAt' || filter.sortBy === 'updatedAt') {
            aValue = (aValue as Date).getTime();
            bValue = (bValue as Date).getTime();
          }

          if (filter.sortOrder === 'desc') {
            return aValue > bValue ? -1 : aValue < bValue ? 1 : 0;
          } else {
            return aValue < bValue ? -1 : aValue > bValue ? 1 : 0;
          }
        });
      } else {
        results.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }

      if (filter.offset) {
        results = results.slice(filter.offset);
      }
      if (filter.limit) {
        results = results.slice(0, filter.limit);
      }

      return results;
    } catch (error: any) {
      await log('error', 'Failed to get media files', { error: error.message });
      return [];
    }
  },

  async getMediaById(id: string): Promise<DbMedia | null> {
    try {
      const media = await db.media.get(id);
      return media || null;
    } catch (error: any) {
      await log('error', `Failed to get media file: ${id}`, { error: error.message });
      return null;
    }
  },

  /** `once`: returns the entry of the same file instead, also if another upload or window has just created it. */
  async createMedia(mediaData: DbMedia, once = false): Promise<DbMedia> {
    try {
      const media: DbMedia = {
        ...mediaData,
        id: mediaData.id || authService.generateUniqueId('media'),
      };

      const isSameFile = ({ checksum, url }: DbMedia) => (!!checksum && checksum === media.checksum) || (!!url && url === media.url);
      const listed = await db.transaction('rw', db.media, async () => {
        const same = once ? await db.media.filter(isSameFile).first() : undefined;
        if (!same) await db.media.add(media);
        return same;
      });
      if (listed) return listed;
      await log('info', `Media file created: ${media.name}`, { mediaId: media.id });

      const created = await db.media.get(media.id);
      if (!created) {
        throw new Error('Failed to create media file');
      }
      return created;
    } catch (error: any) {
      await log('error', `Failed to create media file: ${mediaData.name}`, { error: error.message });
      throw error;
    }
  },

  async updateMedia(id: string, updates: Partial<DbMedia>): Promise<DbMedia> {
    try {
      const existing = await db.media.get(id);
      if (!existing) {
        throw new Error(`Media file not found: ${id}`);
      }

      await db.media.update(id, {
        ...updates,
      });

      await log('info', `Media file updated: ${id}`, { updates });

      const updated = await db.media.get(id);
      if (!updated) {
        throw new Error('Failed to update media file');
      }
      return updated;
    } catch (error: any) {
      await log('error', `Failed to update media file: ${id}`, { error: error.message });
      throw error;
    }
  },

  async deleteMedia(id: string): Promise<void> {
    try {
      const media = await db.media.get(id);
      if (!media) {
        await log('warning', `Media file not found for deletion: ${id}`);
        return;
      }

      await db.media.delete(id);
      await log('info', `Media file deleted: ${media.name}`, { mediaId: id });
    } catch (error: any) {
      await log('error', `Failed to delete media file: ${id}`, { error: error.message });
      throw error;
    }
  },

  async incrementMediaUsageCount(id: string): Promise<void> {
    try {
      const media = await db.media.get(id);
      if (!media) {
        await log('warning', `Media file not found for usage increment: ${id}`);
        return;
      }

      await db.media.update(id, {
        usedCount: (media.usedCount || 0) + 1,
      });

      await log('info', `Media file usage incremented: ${id}`, {
        previousCount: media.usedCount || 0,
        newCount: (media.usedCount || 0) + 1,
      });
    } catch (error: any) {
      await log('error', `Failed to increment media usage count: ${id}`, { error: error.message });
      throw error;
    }
  },

  async getMediaStats(): Promise<{
    totalFiles: number;
    totalSize: number;
    typeDistribution: Record<string, number>;
    recentlyUsed: number;
  }> {
    try {
      const allMedia = await db.media.toArray();

      const totalFiles = allMedia.length;
      const totalSize = allMedia.reduce((sum, media) => sum + media.size, 0);

      const typeDistribution = allMedia.reduce((dist, media) => {
        dist[media.type] = (dist[media.type] || 0) + 1;
        return dist;
      }, {} as Record<string, number>);

      const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const recentlyUsed = allMedia.filter(media => media.updatedAt > oneWeekAgo).length;

      return {
        totalFiles,
        totalSize,
        typeDistribution,
        recentlyUsed,
      };
    } catch (error: any) {
      await log('error', 'Failed to get media stats', { error: error.message });
      return {
        totalFiles: 0,
        totalSize: 0,
        typeDistribution: {},
        recentlyUsed: 0,
      };
    }
  },

  async bulkUpsertMedia(
    mediaFiles: Array<Partial<DbMedia> & { id?: string }>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    if (!Array.isArray(mediaFiles) || mediaFiles.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    await db.transaction('rw', db.media, async () => {
      for (const mediaFile of mediaFiles) {
        let id = mediaFile.id;
        if (id) {
          const existing = await db.media.get(id);
          if (existing) {
            const localVersion = existing.version ?? 0;
            const remoteVersion = mediaFile.version ?? 0;

            if (remoteVersion > localVersion) {
              await db.media.update(id, {
                ...mediaFile,
                updatedAt: mediaFile.updatedAt ? new Date(mediaFile.updatedAt as any) : new Date(),
              });
              updatedIds.push(id);
            }
            continue;
          }
        } else {
          id = authService.generateUniqueId('media');
        }

        await db.media.add({
          ...mediaFile,
          id,
          createdAt: mediaFile.createdAt ? new Date(mediaFile.createdAt as any) : new Date(),
          updatedAt: mediaFile.updatedAt ? new Date(mediaFile.updatedAt as any) : new Date(),
          usedCount: mediaFile.usedCount ?? 0,
          version: mediaFile.version ?? 1,
        } as DbMedia);
        addedIds.push(id);
      }
    });

    await log('info', 'Media files bulk upsert completed', { addedIds, updatedIds });
    return { addedIds, updatedIds };
  },
});

// Export type for IDE support
export type MediaOps = ReturnType<typeof createMediaOps>;
