import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';
import type { DbPlugin } from '../../../types/whatsapp';
import { authService } from '../../../services/authService';

type Deps = { db: WAProDatabase; log: LogFn };

export const createPluginOps = ({ db, log }: Deps) => ({
  async getPlugins() {
    try {
      return await db.plugins.toArray();
    } catch (error: any) {
      await log('error', 'Failed to fetch plugins', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async getPlugin(id: string) {
    try {
      return await db.plugins.get(id);
    } catch (error: any) {
      await log('error', `Failed to get plugin: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async addPlugin(plugin: DbPlugin) {
    try {
      const id = plugin.id || authService.generateUniqueId('plugin');
      await db.plugins.put({ ...plugin, id });
      await log('info', `Plugin added: ${id}`);
      return id;
    } catch (error: any) {
      await log('error', 'Failed to add plugin', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async updatePlugin(id: string, updates: Partial<DbPlugin>) {
    try {
      const existing = await db.plugins.get(id);
      if (!existing) {
        throw new Error(`Plugin not found: ${id}`);
      }
      const updated = {
        ...existing,
        ...updates,
        id,
        updatedAt: new Date(),
      };
      await db.plugins.put(updated);
      await log('info', `Plugin updated: ${id}`);
    } catch (error: any) {
      await log('error', `Failed to update plugin: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async deletePlugin(id: string) {
    try {
      await db.plugins.delete(id);
      await log('info', `Plugin deleted: ${id}`);
    } catch (error: any) {
      await log('error', `Failed to delete plugin: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async togglePlugin(id: string, enabled: boolean) {
    try {
      const existing = await db.plugins.get(id);
      if (!existing) {
        throw new Error(`Plugin not found: ${id}`);
      }
      const updated = {
        ...existing,
        enabled,
        updatedAt: new Date(),
      };
      await db.plugins.put(updated);
      await log('info', `Plugin toggled: ${id}`, { enabled });
    } catch (error: any) {
      await log('error', `Failed to toggle plugin: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },
});

// Export type for IDE support
export type PluginOps = ReturnType<typeof createPluginOps>;
