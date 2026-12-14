import { authService } from '../../../services/authService';
import type { DbCustomTag } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createCustomTagOps = ({ db, log }: Deps) => ({
  async getCustomTags(): Promise<DbCustomTag[]> {
    try {
      return await db.customTags.orderBy('name').toArray();
    } catch (error: any) {
      await log('error', 'Failed to get custom tags', { error: error.message });
      return [];
    }
  },

  async getCustomTag(id: string): Promise<DbCustomTag | null> {
    try {
      const tag = await db.customTags.get(id);
      return tag || null;
    } catch (error: any) {
      await log('error', `Failed to get custom tag: ${id}`, { error: error.message });
      return null;
    }
  },

  async addCustomTag(customTag: DbCustomTag): Promise<DbCustomTag> {
    try {
      const id = customTag.id || authService.generateUniqueId('tag');
      const tag: DbCustomTag = {
        id,
        name: customTag.name.trim(),
        color: customTag.color || '#6b7280',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await db.customTags.add(tag);
      await log('info', `Custom tag added: ${customTag.name}`, tag);
      return tag;
    } catch (error: any) {
      await log('error', 'Failed to add custom tag', { error: error.message });
      throw error;
    }
  },

  async updateCustomTag(id: string, updates: { name?: string; color?: string }): Promise<boolean> {
    try {
      await db.customTags.update(id, {
        ...updates,
        updatedAt: new Date(),
      });
      await log('info', `Custom tag updated: ${id}`, updates);
      return true;
    } catch (error: any) {
      await log('error', `Failed to update custom tag: ${id}`, { error: error.message });
      return false;
    }
  },

  async deleteCustomTag(id: string): Promise<boolean> {
    try {
      await db.customTags.delete(id);
      await log('info', `Custom tag deleted: ${id}`);
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete custom tag: ${id}`, { error: error.message });
      return false;
    }
  },

  async getCustomTagByName(name: string): Promise<DbCustomTag | null> {
    try {
      const tags = await db.customTags.where('name').equals(name.trim()).toArray();
      return tags.length > 0 ? tags[0] : null;
    } catch (error: any) {
      await log('error', `Failed to get custom tag by name: ${name}`, { error: error.message });
      return null;
    }
  },

  async bulkUpsertCustomTags(tags: Array<DbCustomTag>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    for (const tag of tags) {
      if (tag.id !== undefined) {
        const result = await this.updateCustomTag(tag.id, tag);
        if (result) {
          updatedIds.push(tag.id);
          continue;
        }
      }

      const result = await this.addCustomTag(tag);
      if (result.id) {
        addedIds.push(result.id);
      }
    }

    return { addedIds, updatedIds };
  },
});

// Export type for IDE support
export type CustomTagOps = ReturnType<typeof createCustomTagOps>;
