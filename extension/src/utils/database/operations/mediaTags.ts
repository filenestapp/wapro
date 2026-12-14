import { authService } from '../../../services/authService';
import type { DbMediaTag } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createMediaTagOps = ({ db, log }: Deps) => ({
  async getMediaTags(): Promise<DbMediaTag[]> {
    try {
      return await db.mediaTags.orderBy('name').toArray();
    } catch (error: any) {
      await log('error', 'Failed to get media tags', { error: error.message });
      return [];
    }
  },

  async getMediaTag(id: string): Promise<DbMediaTag | null> {
    try {
      const tag = await db.mediaTags.get(id);
      return tag || null;
    } catch (error: any) {
      await log('error', `Failed to get media tag: ${id}`, { error: error.message });
      return null;
    }
  },

  async addMediaTag(mediaTag: DbMediaTag): Promise<DbMediaTag> {
    try {
      if(!mediaTag.id){
        mediaTag.id = authService.generateUniqueId('mediaTag');
      }
      const tag: DbMediaTag = {
        id: mediaTag.id,
        name: mediaTag.name.trim(),
        color: mediaTag.color || '#6b7280',
        usageCount: mediaTag.usageCount || 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await db.mediaTags.add(tag);
      await log('info', `Media tag added: ${mediaTag.name}`);
      return tag;
    } catch (error: any) {
      await log('error', 'Failed to add media tag', { error: error.message });
      throw error;
    }
  },

  async updateMediaTag(id: string, updates: Partial<DbMediaTag>): Promise<DbMediaTag | null> {
    try {
      await db.mediaTags.update(id, updates);
      const updatedTag = await db.mediaTags.get(id);
      if (updatedTag) {
        await log('info', `Media tag updated: ${id}`, updates);
      }
      return updatedTag || null;
    } catch (error: any) {
      await log('error', `Failed to update media tag: ${id}`, { error: error.message });
      return null;
    }
  },

  async deleteMediaTag(id: string): Promise<boolean> {
    try {
      await db.mediaTags.delete(id);
      await log('info', `Media tag deleted: ${id}`);
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete media tag: ${id}`, { error: error.message });
      return false;
    }
  },

  async getMediaTagByName(name: string): Promise<DbMediaTag | null> {
    try {
      const tags = await db.mediaTags.where('name').equals(name.trim()).toArray();
      return tags.length > 0 ? tags[0] : null;
    } catch (error: any) {
      await log('error', `Failed to get media tag by name: ${name}`, { error: error.message });
      return null;
    }
  },

  async incrementMediaTagUsage(id: string): Promise<boolean> {
    try {
      const tag = await db.mediaTags.get(id);
      if (!tag) return false;

      const currentUsage = tag.usageCount || 0;
      await db.mediaTags.update(id, {
        usageCount: currentUsage + 1,
        updatedAt: new Date(),
      });

      return true;
    } catch (error: any) {
      await log('error', `Failed to increment media tag usage: ${id}`, { error: error.message });
      return false;
    }
  },

  async decrementMediaTagUsage(id: string): Promise<boolean> {
    try {
      const tag = await db.mediaTags.get(id);
      if (!tag) return false;

      const currentUsage = tag.usageCount || 0;
      await db.mediaTags.update(id, {
        usageCount: Math.max(0, currentUsage - 1),
        updatedAt: new Date(),
      });

      return true;
    } catch (error: any) {
      await log('error', `Failed to decrement media tag usage: ${id}`, { error: error.message });
      return false;
    }
  },
});

// Export type for IDE support
export type MediaTagOps = ReturnType<typeof createMediaTagOps>;
