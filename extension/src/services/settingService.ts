import type { DbSetting } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type { SettingCreatePayload } from './dataProviders/types';

export const settingService = {
  async list(): Promise<DbSetting[]> {
    return getDataProvider().settings.list();
  },

  async get(key: string): Promise<any> {
    const setting = await getDataProvider().settings.get(key);
    return setting?.value;
  },

  async getSetting(key: string, defaultValue?: any): Promise<any> {
    try {
      const setting = await getDataProvider().settings.get(key);
      return setting?.value ?? defaultValue;
    } catch (error) {
      return defaultValue;
    }
  },

  async set(key: string, value: any): Promise<DbSetting> {
    return getDataProvider().settings.set(key, value);
  },

  async setSetting(key: string, value: any): Promise<DbSetting> {
    return getDataProvider().settings.set(key, value);
  },

  async delete(key: string): Promise<void> {
    await getDataProvider().settings.delete(key);
  },

  async bulkUpsert(settings: Array<SettingCreatePayload>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().settings.bulkUpsert(settings);
  },
};

export type { SettingCreatePayload };