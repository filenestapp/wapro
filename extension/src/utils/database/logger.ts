import type { DbLog } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import type { WAProDatabase } from './schema';

export type LogLevel = 'info' | 'error' | 'warning';
export type LogFn = (type: LogLevel, message: string, data?: any) => Promise<void>;

export const createLogger = (db: WAProDatabase) => {
  const log: LogFn = async (type, message, data) => {
    debugLogger.log('LOG: ', type, message, data);
  };

  const recentLog: LogFn = async (type, message, data) => {
    try {
      await db.logs.add({
        type,
        message,
        data,
        timestamp: new Date(),
      } as DbLog);

      const logCount = await db.logs.count();
      if (logCount > 1000) {
        const oldestLogs = await db.logs.orderBy('timestamp').limit(logCount - 1000).primaryKeys();
        await db.logs.bulkDelete(oldestLogs);
      }
    } catch (error) {
      debugLogger.error('Failed to log:', error);
    }
  };

  const getLogs = async (limit = 100, type: LogLevel | null = null) => {
    try {
      let query = db.logs.orderBy('timestamp').reverse();

      if (type) {
        query = query.and(log => log.type === type);
      }

      return await query.limit(limit).toArray();
    } catch (error) {
      debugLogger.error('Failed to fetch logs:', error);
      return [];
    }
  };

  return { log, recentLog, getLogs };
};
