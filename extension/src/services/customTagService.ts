import { dbUtils } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { DbCustomTag } from '../types/whatsapp';
import { CustomTagCreatePayload, CustomTagUpdatePayload } from './dataProviders/types';
import { getDataProvider } from './dataProvider';

class CustomTagService {
  /**
   * Get all custom tags
   */
  async list(): Promise<DbCustomTag[]> {
    return await getDataProvider().customTags.list();
  }

  /**
   * Get a custom tag by ID
   */
  async get(id: string): Promise<DbCustomTag | null> {
    return await getDataProvider().customTags.get(id);
  }

  /**
   * Get a custom tag by name
   */
  async getByName(name: string): Promise<DbCustomTag | null> {
    return getDataProvider().customTags.getByName(name);
  }

  /**
   * Create a new custom tag
   */
  async create(payload: CustomTagCreatePayload): Promise<DbCustomTag> {
    // Check if tag with this name already exists
    return getDataProvider().customTags.create(payload);
  }

  /**
   * Update a custom tag
   */
  async update(id: string, payload: CustomTagUpdatePayload): Promise<DbCustomTag | null> {

    return getDataProvider().customTags.update(id, payload);
  }

  /**
   * Delete a custom tag
   */
  async delete(id: string): Promise<void> {
    return getDataProvider().customTags.delete(id);
  }

  /**
   * Set tag color
   */
  async setColor(id: string, color: string): Promise<DbCustomTag | null> {
    return await this.update(id, { color });
  }

  /**
   * Rename a tag
   */
  async rename(id: string, newName: string): Promise<DbCustomTag | null> {
    return await this.update(id, { name: newName });
  }

  /**
   * Get tag colors as a map
   */
  async getColorMap(): Promise<Record<string, string>> {
    const tags = await this.list();
    const colorMap: Record<string, string> = {};
    tags.forEach(tag => {
      if (tag.color) {
        colorMap[tag.name] = tag.color;
      }
    });
    return colorMap;
  }

  /**
   * Migrate tags from settings table (one-time migration)
   */
  async migrateFromSettings(): Promise<void> {
    try {
      // Get tags from settings
      const availableTags = await dbUtils.getSetting('availableTags', []);
      const tagColors = await dbUtils.getSetting('tagColors', {});

      // Get existing tags in customTags table
      const existingTags = await this.list();
      const existingTagNames = new Set(existingTags.map(t => t.name));

      // Migrate only tags that don't exist yet
      for (const tagName of availableTags) {
        if (!existingTagNames.has(tagName)) {
          const color = tagColors[tagName] || '#6b7280';
          await this.create({ name: tagName, color });
        }
      }

      debugLogger.log(`Migrated ${availableTags.length} tags from settings to customTags table`);
    } catch (error) {
      debugLogger.error('Failed to migrate tags from settings:', error);
    }
  }
}

export const customTagService = new CustomTagService();
