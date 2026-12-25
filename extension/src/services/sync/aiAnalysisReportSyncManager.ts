import { startTimer } from '../access';
import { db, dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbAIAnalysisReport } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudAIAnalysisReportsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

interface SyncAIAnalysisReportItem {
  id: string;
  title?: string;
  description?: string;
  promptId?: string;
  promptName?: string;
  promptType?: string;
  contacts?: Array<{ id: string; name: string; phone?: string }>;
  messageCount?: number;
  results?: any;
  contactDetails?: any[];
  status?: 'completed' | 'failed' | 'processing';
  error?: string;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
  markdownContent?: string;
}

type SyncPushPayload = {
  reports: Array<{
    id: string;
    payload: Partial<DbAIAnalysisReport>;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

interface SyncPushResponse {
  synced?: SyncAIAnalysisReportItem[];
  conflicts?: SyncAIAnalysisReportItem[];
}

class AIAnalysisReportSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get module(): SyncModule {
    return getModuleByKey('aiAnalysisReports') || {
      key: 'aiAnalysisReports',
      name: 'AI Analysis Reports',
      storageKey: 'cloudAIAnalysisReportsLastSync'
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  private get syncInterval(): number {
    return this.module.syncInterval || 5 * 60_000;
  }

  startInterval() {
    if (this.intervalId !== null) return;
    this.intervalId = startTimer('cloud', () => void this.syncAll(), this.syncInterval);
  }

  stopInterval() {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  async syncAll(): Promise<ModuleSyncResult> {
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping todo sync');
      return { status: 'skipped' };
    }
    return this.performSync();
  }

  async performSync(): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;
    try {
      const lastSyncIso = await this.getLastSync();
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;

      await this.pushChanges(lastSync);
      await this.pullChanges(lastSync);

      await this.setLastSync(new Date().toISOString());
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('AI Analysis Report sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const reports = await db.aiAnalysisReports.toArray();
      const dirty = reports.filter(report => {
        if (!report.updatedAt) return true;
        if (!lastSync) return true;
        return report.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncPushPayload = {
        reports: dirty.map(report => ({
          id: String(report.id ?? ''),
          payload: {
            title: report.title,
            description: report.description,
            promptId: report.promptId,
            promptName: report.promptName,
            promptType: report.promptType,
            contacts: report.contacts,
            messageCount: report.messageCount,
            results: report.results,
            contactDetails: report.contactDetails,
            status: report.status,
            error: report.error,
          },
          updatedAt: (report.updatedAt ?? new Date()).toISOString(),
          version: report.version || 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('aiAnalysisReport');
      const response = await apiClient.request<SyncPushResponse, SyncPushPayload>(
        '/user/sync/ai-reports',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        await this.applyRemoteReport(item, deletedHere);
      }
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('AI Analysis Report sync conflicts detected:', conflicts.length);
        for (const item of conflicts) {
          await this.applyRemoteReport(item, deletedHere);
        }
      }
    } catch (error) {
      debugLogger.warn('Failed to push AI Analysis Report changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('aiAnalysisReport');
      const response = await apiClient.request<{ reports: SyncAIAnalysisReportItem[] }>(`/user/sync/ai-reports${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.reports ?? [];
      for (const item of items) {
        await this.applyRemoteReport(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull AI Analysis Report changes:', error);
      throw error;
    }
  }

  private async applyRemoteReport(item: SyncAIAnalysisReportItem, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await db.aiAnalysisReports.get(id);

    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (localVersion > remoteVersion) {
      debugLogger.log('Local version is newer, skipping remote report:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await db.aiAnalysisReports.delete(existing.id);
      }
      return;
    }

    if (!existing && await deletedHere(id)) return;

    if (localVersion > 0 && localVersion === remoteVersion) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const record: DbAIAnalysisReport = {
      id: item.id,
      title: item.title ?? '',
      description: item.description ?? '',
      promptId: item.promptId ?? '',
      promptName: item.promptName ?? '',
      promptType: item.promptType ?? '',
      contacts: item.contacts ?? [],
      messageCount: item.messageCount ?? 0,
      results: item.results,
      contactDetails: item.contactDetails ?? [],
      status: item.status ?? 'completed',
      error: item.error,
      createdAt: remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      version: remoteVersion,
      markdownContent: item.markdownContent
    };

    await dbUtils.createAIAnalysisReport(record);
  }

  private async getLastSync(): Promise<string | null> {
    const setting = await db.settings.get(this.storageKey);
    return setting?.value ?? null;
  }

  private async setLastSync(value: string) {
    await settingService.setSetting(this.storageKey, value);
    // await db.settings.put({ key: this.storageKey, value, updatedAt: new Date() });
  }
}

export const aiAnalysisReportSyncManager = new AIAnalysisReportSyncManager();
