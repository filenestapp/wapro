import type { DbCallLog } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Filter = {
  search?: string;
  fromMe?: boolean;
  isVideoCall?: boolean;
  outcome?: string;
  limit?: number;
  offset?: number;
};

type Deps = { db: WAProDatabase; log: LogFn };

const CALL_LOG_FIELDS = [
  'remote',
  'from',
  'to',
  'fromMe',
  'type',
  'timestamp',
  'callOutcome',
  'isVideoCall',
  'callDuration',
  'callCreator',
  'callParticipants',
  'isCallLink',
  'viewMode',
  'messageRangeIndex',
  'rowId',
  'isMdHistoryMsg',
  'star',
  'ephemeralDuration',
] as const;

function comparableValue(value: unknown): unknown {
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(comparableValue);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        result[key] = comparableValue((value as Record<string, unknown>)[key]);
        return result;
      }, {});
  }
  return value;
}

function callLogChanged(existing: DbCallLog, incoming: DbCallLog): boolean {
  return CALL_LOG_FIELDS.some(field => (
    JSON.stringify(comparableValue(existing[field])) !== JSON.stringify(comparableValue(incoming[field]))
  ));
}

export const createCallLogOps = ({ db }: Deps) => ({
  async getCallLogs(filter: Filter = {}): Promise<DbCallLog[]> {
    let query = db.callLogs.toCollection();

    if (typeof filter.fromMe === 'boolean') {
      query = query.filter(log => log.fromMe === filter.fromMe);
    }

    if (typeof filter.isVideoCall === 'boolean') {
      query = query.filter(log => (log.isVideoCall || false) === filter.isVideoCall);
    }

    if (filter.outcome) {
      const target = filter.outcome.toLowerCase();
      query = query.filter(log => (log.callOutcome || '').toLowerCase() === target);
    }

    if (filter.search) {
      const search = filter.search.toLowerCase();
      query = query.filter(log => {
        return (
          log.remote._serialized?.toLowerCase().includes(search) ||
          log.from._serialized?.toLowerCase().includes(search) ||
          log.to._serialized?.toLowerCase().includes(search)
        );
      });
    }

    let results = await query.toArray();
    results.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    if (filter.offset) {
      results = results.slice(filter.offset);
    }
    if (filter.limit) {
      results = results.slice(0, filter.limit);
    }

    return results;
  },

  async getCallLogById(id: string): Promise<DbCallLog | null> {
    return (await db.callLogs.get(id)) || null;
  },

  async bulkUpsertCallLogs(
    logs: DbCallLog[]
  ): Promise<{ addedIds: string[]; updatedIds: string[]; needSyncLogs: DbCallLog[] }> {
    if (!Array.isArray(logs) || logs.length === 0) {
      return { addedIds: [], updatedIds: [], needSyncLogs: [] };
    }

    const addedIds: string[] = [];
    const updatedIds: string[] = [];
    const needSyncLogs: DbCallLog[] = [];

    await db.transaction('rw', db.callLogs, async () => {
      for (const logItem of logs) {
        if (!logItem.id) {
          continue;
        }
        const existing = await db.callLogs.get(logItem.id);
        if (existing) {
          if (!callLogChanged(existing, logItem)) {
            continue;
          }
          const existingVersion = Number(existing.version) || 1;
          const incomingVersion = Number(logItem.version) || 1;
          await db.callLogs.update(logItem.id, {
            ...existing,
            ...logItem,
            timestamp: logItem.timestamp ? new Date(logItem.timestamp as any) : existing.timestamp,
            // Device call logs can report version=1 even after the final outcome
            // changes. Bump the local version so the corrected state reaches cloud sync.
            version: Math.max(existingVersion + 1, incomingVersion),
            updatedAt: new Date(),
          });
          updatedIds.push(logItem.id);
          needSyncLogs.push(logItem);
        } else {
          await db.callLogs.add({
            ...logItem,
            timestamp: logItem.timestamp ? new Date(logItem.timestamp as any) : new Date(),
            version: logItem.version ?? 1,
            updatedAt: new Date(),
          } as DbCallLog);
          addedIds.push(logItem.id);
          needSyncLogs.push(logItem);
        }
      }
    });

    return { addedIds, updatedIds, needSyncLogs };
  },

  async deleteCallLog(id: string): Promise<void> {
    await db.callLogs.delete(id);
  },

  async createCallLog(payload: DbCallLog) {
    await db.callLogs.put(payload);
  },

  async updateCallLog(id: string, payload: Partial<DbCallLog>) {
    await db.callLogs.update(id, payload);
  },
});

// Export type for IDE support
export type CallLogOps = ReturnType<typeof createCallLogOps>;
