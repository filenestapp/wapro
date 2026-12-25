import { startTimer } from '../access';
import { db, dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbCallLog, wid } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getDataProvider } from '../dataProvider';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import { mapRawCallLog } from '../callLogMapper';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudCallLogsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;
const RECENT_CALL_LOG_SYNC_COUNT = 50;

interface SyncCallLogItem {
  id: string;
  payload: Partial<DbCallLog>;
  updatedAt: string;
  version?: number;
  deleted?: boolean;
}

interface SyncPushPayload {
  logs: Array<{
    id: string;
    payload: Partial<DbCallLog>;
    updatedAt: string;
    version?: number;
    deleted?: boolean;
  }>;
}

interface SyncPushResponse {
  synced?: SyncCallLogItem[];
  conflicts?: SyncCallLogItem[];
}

class CallLogSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private deviceLogFetcher: ((count: number) => Promise<any[]>) | null = null;

  private get module(): SyncModule {
    return getModuleByKey('callLogs') || {
      key: 'callLogs',
      name: 'Call Logs',
      storageKey: 'cloudCallLogsLastSync'
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  private get syncInterval(): number {
    return this.module.syncInterval || 5 * 60_000;
  }

  setDeviceLogFetcher(fetcher: ((count: number) => Promise<any[]>) | null) {
    this.deviceLogFetcher = fetcher;
  }

  startInterval() {
    if (this.intervalId !== null) return;
    this.intervalId = startTimer('cloud',
      () => void this.syncRecentFromDevice(RECENT_CALL_LOG_SYNC_COUNT),
      this.syncInterval
    );
    debugLogger.log(`CallLogSyncManager: started recent call log sync every ${this.syncInterval}ms`);
  }

  stopInterval() {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
      debugLogger.log('CallLogSyncManager: stopped recent call log sync');
    }
  }

  async syncAll(options?: { advanceLastSync?: boolean }): Promise<ModuleSyncResult> {
    const enabled = await isCloudSyncEnabled();
    if (!enabled) return { status: 'skipped' };
    return this.performSync(options);
  }

  async syncRecentFromDevice(count = RECENT_CALL_LOG_SYNC_COUNT): Promise<ModuleSyncResult> {
    const enabled = await isCloudSyncEnabled();
    if (!enabled) {
      debugLogger.log('Cloud sync is disabled, skipping recent call log sync');
      return { status: 'skipped' };
    }
    if (this.syncing) {
      debugLogger.log('CallLogSyncManager: sync already in progress, skipping recent call log sync');
      return { status: 'skipped' };
    }
    if (!this.deviceLogFetcher) {
      debugLogger.warn('CallLogSyncManager: no device call log fetcher configured');
      return { status: 'skipped' };
    }

    let deviceSyncFailed = false;
    this.syncing = true;
    try {
      const recentCount = Math.max(1, Math.min(50, Number(count) || RECENT_CALL_LOG_SYNC_COUNT));
      debugLogger.log(`CallLogSyncManager: syncing recent ${recentCount} call logs from device`);
      const rawLogs = await this.deviceLogFetcher(recentCount);
      await this.syncRawLogs(rawLogs);
    } catch (error) {
      deviceSyncFailed = true;
      debugLogger.warn('CallLogSyncManager: recent device call log sync failed:', error);
    } finally {
      this.syncing = false;
    }

    const cloudResult = await this.syncAll(deviceSyncFailed ? { advanceLastSync: false } : undefined);
    if (deviceSyncFailed || cloudResult.status === 'failed') {
      return { status: 'failed' };
    }
    return cloudResult;
  }

  async syncRawLogs(rawLogs: any[]) {
    if (!Array.isArray(rawLogs) || rawLogs.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    const normalized = rawLogs
      .map(mapRawCallLog)
      .filter((log): log is DbCallLog => !!log);

    if (normalized.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    return getDataProvider().callLogs.bulkUpsert(normalized);
  }

  async performSync(options: { advanceLastSync?: boolean } = {}): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;
    try {
      const lastSyncIso = await this.getLastSync();
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;

      await this.pushChanges(lastSync);
      await this.pullChanges(lastSync);

      if (options.advanceLastSync !== false) {
        await this.setLastSync(new Date().toISOString());
      }
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('Call log sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    const logs = await db.callLogs.toArray();
    const dirty = logs.filter(log => {
      if (!log.updatedAt) return true;
      if (!lastSync) return true;
      return log.updatedAt > lastSync;
    });
    if (dirty.length === 0) return;

    const payload: SyncPushPayload = {
      logs: dirty.map(log => ({
        id: String(log.id),
        payload: {
          remote: log.remote,
          from: log.from,
          to: log.to,
          fromMe: log.fromMe,
          type: log.type,
          t: log.timestamp?.getTime?.() ? Math.floor(log.timestamp.getTime() / 1000) : undefined,
          callOutcome: log.callOutcome,
          isVideoCall: log.isVideoCall,
          callDuration: log.callDuration,
          callCreator: log.callCreator,
          callParticipants: log.callParticipants,
          viewMode: log.viewMode,
          messageRangeIndex: log.messageRangeIndex,
          rowId: log.rowId,
          isMdHistoryMsg: log.isMdHistoryMsg,
          isCallLink: log.isCallLink,
          star: log.star,
          ephemeralDuration: log.ephemeralDuration
        } as any,
        updatedAt: (log.updatedAt ?? new Date()).toISOString(),
        version: log.version ?? 1,
        deleted: log.deleted ?? false,
      })),
    };

    const deletedHere = watchDeletions('callLog');
    const response = await apiClient.request<SyncPushResponse, SyncPushPayload>(
      '/user/sync/call-logs',
      {
        method: 'POST',
        body: payload,
        suppressErrorToast: true,
      }
    );

    const synced = response.data?.synced ?? [];
    for (const item of synced) {
      await this.applyRemote(item, deletedHere);
    }
    const conflicts = response.data?.conflicts ?? [];
    for (const item of conflicts) {
      await this.applyRemote(item, deletedHere);
    }
  }

  private async pullChanges(lastSync?: Date) {
    const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
    const deletedHere = watchDeletions('callLog');
    const response = await apiClient.request<{ logs: SyncCallLogItem[] }>(`/user/sync/call-logs${sinceParam}`, { suppressErrorToast: true });
    const items = response.data?.logs ?? [];
    for (const item of items) {
      await this.applyRemote(item, deletedHere);
    }
  }

  private async applyRemote(item: SyncCallLogItem, deletedHere: DeletedHere) {
    const existing = await db.callLogs.get(item.id);
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;
    if (existing && localVersion > remoteVersion) return;
    if (item.deleted) {
      if (existing) await db.callLogs.delete(item.id);
      return;
    }

    if (!existing && await deletedHere(item.id)) return;
    const record: DbCallLog = {
      id: item.id,
      remote: item.payload.remote as wid,
      from: item.payload.from as wid,
      to: item.payload.to as wid,
      fromMe: !!item.payload.fromMe,
      type: item.payload.type as any,
      timestamp: item.payload.timestamp instanceof Date
        ? item.payload.timestamp
        : new Date((item.payload as any).t ? (Number((item.payload as any).t) * 1000) : Date.now()),
      callOutcome: item.payload.callOutcome,
      isVideoCall: item.payload.isVideoCall,
      callDuration: item.payload.callDuration,
      callCreator: item.payload.callCreator,
      callParticipants: item.payload.callParticipants as any,
      viewMode: item.payload.viewMode,
      messageRangeIndex: item.payload.messageRangeIndex,
      rowId: item.payload.rowId as any,
      isMdHistoryMsg: item.payload.isMdHistoryMsg,
      isCallLink: (item.payload as any).isCallLink,
      star: (item.payload as any).star,
      ephemeralDuration: (item.payload as any).ephemeralDuration,
      version: remoteVersion,
      deleted: item.deleted ?? false,
      updatedAt: item.updatedAt ? new Date(item.updatedAt) : new Date(),
    };
    if (existing) {
      await dbUtils.updateCallLog(record.id, record);
    } else {
      await dbUtils.createCallLog(record);
    }
  }

  private async getLastSync(): Promise<string | null> {
    const setting = await db.settings.get(this.storageKey);
    return (setting as any)?.value ?? null;
  }

  private async setLastSync(value: string) {
    await settingService.setSetting(this.storageKey, value);
    // await db.settings.put({ key: this.storageKey, value, updatedAt: new Date() } as any);
  }
}

export const callLogSyncManager = new CallLogSyncManager();
