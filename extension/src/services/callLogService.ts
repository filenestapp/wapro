import { getDataProvider } from './dataProvider';
import type { DbCallLog } from '../types/whatsapp';
import whatsappService from './whatsapp';
import { mapRawCallLog } from './callLogMapper';

export const callLogService = {
  async list(filter: any = {}): Promise<DbCallLog[]> {
    return getDataProvider().callLogs.list(filter);
  },

  async get(id: string): Promise<DbCallLog | null> {
    return getDataProvider().callLogs.get(id);
  },

  async syncFromDevice(count = 50): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const logs = await whatsappService.request('GET_CALL_LOGS', { count });
    if (!Array.isArray(logs)) {
      return { addedIds: [], updatedIds: [] };
    }

    const normalized = logs
      .map(mapRawCallLog)
      .filter((log): log is DbCallLog => !!log);

    if (normalized.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    return getDataProvider().callLogs.bulkUpsert(normalized);
  },

  async upsert(logs: Array<Partial<DbCallLog> & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().callLogs.bulkUpsert(logs);
  },

  async delete(id: string): Promise<void> {
    return getDataProvider().callLogs.delete(id);
  }
};

export default callLogService;
