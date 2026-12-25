import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createSettingOps = ({ db, log }: Deps) => ({
  async getSetting(key: any, defaultValue: any = null) {
    try {
      const setting = await db.settings.get(key);
      return setting ? setting.value : defaultValue;
    } catch (error: any) {
      await log('error', `Failed to get setting: ${key}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return defaultValue;
    }
  },

  async setSetting(key: any, value: any) {
    try {
      await db.settings.put({
        key,
        value,
        updatedAt: new Date(),
      });
      // debugLogger.warn(`Setting updated: ${key}`, { value });
      await log('info', `Setting updated: ${key}`, { value });
      return true;
    } catch (error: any) {
      await log('error', `Failed to set setting: ${key}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async getSettings() {
    try {
      return await db.settings.toArray();
    } catch (error: any) {
      await log('error', 'Failed to fetch settings', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async deleteSetting(key: string) {
    try {
      await db.settings.delete(key);
      await log('info', `Setting deleted: ${key}`);
    } catch (error: any) {
      await log('error', `Failed to delete setting: ${key}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async bulkUpsertSettings(settings: Array<any>) {
    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    try {
      await db.transaction('rw', db.settings, async () => {
        for (const setting of settings) {
          const requestedUpdatedAt = setting.updatedAt instanceof Date
            ? setting.updatedAt
            : setting.updatedAt
              ? new Date(setting.updatedAt)
              : new Date();
          const updatedAt = Number.isFinite(requestedUpdatedAt.getTime())
            ? requestedUpdatedAt
            : new Date();
          const existing = await db.settings.get(setting.key);
          if (existing) {
            await db.settings.update(setting.key, {
              value: setting.value,
              updatedAt,
              copied: undefined,
            });
            updatedIds.push(setting.key);
          } else {
            await db.settings.add({
              key: setting.key,
              value: setting.value,
              updatedAt,
            });
            addedIds.push(setting.key);
          }
        }
      });

      await log('info', `Bulk upsert settings completed`, { addedIds, updatedIds });
      return { addedIds, updatedIds };
    } catch (error: any) {
      await log('error', 'Failed to bulk upsert settings', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },
});

// Export type for IDE support
export type SettingOps = ReturnType<typeof createSettingOps>;
