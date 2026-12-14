import { hybridDataProvider } from './dataProviders/hybridProvider';
import { debugLogger } from '../utils/debug';
import type { DbMediaTag } from '../types/whatsapp';

/**
 * Tag Service
 * Manages tag CRUD operations and media file tagging using hybrid data provider
 */
export class TagService {
  /**
   * Get all tags
   */
  async list(): Promise<DbMediaTag[]> {
    try {
      return await hybridDataProvider.mediaTags.list();
    } catch (error) {
      debugLogger.error('Failed to get tags:', error);
      return [];
    }
  }

  /**
   * Get tag by ID
   */
  async get(id: string): Promise<DbMediaTag | null> {
    try {
      return await hybridDataProvider.mediaTags.get(id);
    } catch (error) {
      debugLogger.error('Failed to get tag:', error);
      return null;
    }
  }

  /**
   * Get tag by name
   */
  async getByName(name: string): Promise<DbMediaTag | null> {
    try {
      return await hybridDataProvider.mediaTags.getByName(name);
    } catch (error) {
      debugLogger.error('Failed to get tag by name:', error);
      return null;
    }
  }

  /**
   * Create new tag
   */
  async create(tagData: Omit<DbMediaTag, 'id' | 'createdAt' | 'updatedAt'>): Promise<DbMediaTag> {
    try {
      // Check if tag with same name already exists
      const existingTag = await this.getByName(tagData.name);
      if (existingTag) {
        throw new Error(`Tag "${tagData.name}" already exists`);
      }

      const tagPayload = {
        name: tagData.name.trim(),
        color: tagData.color || '#3b82f6',
        usageCount: tagData.usageCount || 0
      };

      return await hybridDataProvider.mediaTags.create(tagPayload);
    } catch (error) {
      debugLogger.error('Failed to create tag:', error);
      throw error;
    }
  }

  /**
   * Update existing tag
   */
  async update(id: string, updates: Partial<DbMediaTag>): Promise<DbMediaTag | null> {
    try {
      const existingTag = await this.get(id);
      if (!existingTag) {
        throw new Error('Tag not found');
      }

      const oldName = existingTag.name;
      const newName = updates.name ? updates.name.trim() : existingTag.name;

      // Check if name is being updated and if new name already exists
      if (updates.name && updates.name !== existingTag.name) {
        const existingTagByName = await this.getByName(updates.name);
        if (existingTagByName && existingTagByName.id !== id) {
          throw new Error(`Tag "${updates.name}" already exists`);
        }
      }

      const updatePayload = {
        name: newName,
        color: updates.color ?? existingTag.color,
        usageCount: updates.usageCount ?? existingTag.usageCount
      };

      const updatedTag = await hybridDataProvider.mediaTags.update(id, updatePayload);

      // If tag name changed, update all media files that contain this tag
      if (updates.name && updates.name !== oldName) {
        await this.updateTagNameInAllMedia(oldName, newName);
      }

      return updatedTag;
    } catch (error) {
      debugLogger.error('Failed to update tag:', error);
      throw error;
    }
  }

  /**
   * Delete tag
   */
  async delete(id: string): Promise<void> {
    try {
      const tag = await this.get(id);
      if (!tag) {
        throw new Error('Tag not found');
      }
      await hybridDataProvider.mediaTags.delete(id);

      // Remove tag from all media files
      await this.removeTagFromAllMedia(tag.name);
    } catch (error) {
      debugLogger.error('Failed to delete tag:', error);
      throw error;
    }
  }

  /**
   * Get media file tags
   */
  async getMediaTags(mediaId: string): Promise<string[]> {
    try {
      const media = await hybridDataProvider.media.get(mediaId);
      return media?.tags || [];
    } catch (error) {
      debugLogger.error('Failed to get media tags:', error);
      return [];
    }
  }

  /**
   * Add tag to media file
   */
  async addTagToMedia(mediaId: string, tagName: string): Promise<void> {
    try {
      const media = await hybridDataProvider.media.get(mediaId);
      if (!media) {
        throw new Error('Media file not found');
      }

      const currentTags = media.tags || [];

      if (!currentTags.includes(tagName)) {
        const updatedTags = [...currentTags, tagName];
        await hybridDataProvider.media.update(mediaId, { tags: updatedTags });

        // Increment tag usage count
        const tag = await this.getByName(tagName);
        if (tag && tag.id) {
          await hybridDataProvider.mediaTags.incrementUsage(tag.id);
        }
      }
    } catch (error) {
      debugLogger.error('Failed to add tag to media:', error);
      throw error;
    }
  }

  /**
   * Remove tag from media file
   */
  async removeTagFromMedia(mediaId: string, tagName: string): Promise<void> {
    try {
      const media = await hybridDataProvider.media.get(mediaId);
      if (!media) {
        throw new Error('Media file not found');
      }

      const currentTags = media.tags || [];
      const updatedTags = currentTags.filter(tag => tag !== tagName);

      await hybridDataProvider.media.update(mediaId, { tags: updatedTags });

      // Decrement tag usage count by finding and updating the tag
      const tag = await this.getByName(tagName);
      if (tag && tag.id && tag.usageCount > 0) {
        await hybridDataProvider.mediaTags.update(tag.id, { usageCount: tag.usageCount - 1 });
      }
    } catch (error) {
      debugLogger.error('Failed to remove tag from media:', error);
      throw error;
    }
  }

  /**
   * Update media tags (replace all tags for a media file)
   */
  async updateMediaTags(mediaId: string, tagNames: string[]): Promise<void> {
    try {
      const media = await hybridDataProvider.media.get(mediaId);
      if (!media) {
        throw new Error('Media file not found');
      }

      await hybridDataProvider.media.update(mediaId, { tags: [...new Set(tagNames)] });
    } catch (error) {
      debugLogger.error('Failed to update media tags:', error);
      throw error;
    }
  }

  /**
   * Get tags with usage statistics
   */
  async getTagsWithStats(): Promise<DbMediaTag[]> {
    try {
      return await this.list();
    } catch (error) {
      debugLogger.error('Failed to get tags with stats:', error);
      return [];
    }
  }

  /**
   * Get available colors for tags
   */
  async getAvailableColors(): Promise<string[]> {
    return [
      '#ef4444', // red
      '#f97316', // orange
      '#eab308', // yellow
      '#22c55e', // green
      '#06b6d4', // cyan
      '#3b82f6', // blue
      '#8b5cf6', // violet
      '#ec4899', // pink
      '#6b7280', // gray
      '#059669', // emerald
      '#7c3aed', // purple
      '#dc2626', // red-600
    ];
  }


  /**
   * Remove tag from all media files by tag ID
   */
  private async removeTagFromAllMedia(tagName: string): Promise<void> {
    try {
      
      // Get all media and filter by those that contain this tag
      const allMedia = await hybridDataProvider.media.list();

      for (const media of allMedia) {
        if (media.tags && media.tags.includes(tagName)) {
          const updatedTags = media.tags.filter(t => t !== tagName);
          await hybridDataProvider.media.update(media.id!, { tags: updatedTags });
        }
      }
    } catch (error) {
      debugLogger.error('Failed to remove tag from all media:', error);
    }
  }

  /**
   * Update tag name in all media files
   */
  private async updateTagNameInAllMedia(oldName: string, newName: string): Promise<void> {
    try {
      // Get all media and filter by those that contain the old tag name
      const allMedia = await hybridDataProvider.media.list();

      for (const media of allMedia) {
        if (media.tags && media.tags.includes(oldName)) {
          const updatedTags = media.tags.map(t => t === oldName ? newName : t);
          await hybridDataProvider.media.update(media.id!, { tags: updatedTags });
        }
      }
    } catch (error) {
      debugLogger.error('Failed to update tag name in all media:', error);
    }
  }
}

// Export a singleton instance
export const tagService = new TagService();