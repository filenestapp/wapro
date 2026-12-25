import { startTimer } from '../access';
import { db, dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbMedia, DbMediaTag } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';
import { currentAccount } from '../currentAccount';
import { changeWaits, watchDeletions, type DeletedHere } from './deletedHere';

// export const LAST_MEDIA_SYNC_KEY = 'cloudMediaLastSync';
// export const LAST_MEDIA_TAGS_SYNC_KEY = 'cloudMediaTagsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

const MEDIA_CURSOR_KEY = 'cloudMediaPullCursor';

interface SyncMediaItem {
  id: string;
  name?: string;
  originalName?: string;
  type?: string;
  size?: number;
  url?: string;
  localPath?: string;
  mimeType?: string;
  chatId?: string;
  messageId?: string;
  width?: number;
  height?: number;
  duration?: number;
  tags?: string[];
  description?: string;
  thumbnailUrl?: string;
  usedCount?: number;
  checksum?: string;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
}

interface SyncMediaTagItem {
  id: string;
  name?: string;
  color?: string;
  usageCount?: number;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
}

type SyncMediaPushPayload = {
  media: Array<{
    id: string;
    name?: string;
    originalName?: string;
    type?: string;
    size?: number;
    url?: string;
    localPath?: string;
    mimeType?: string;
    chatId?: string;
    messageId?: string;
    width?: number;
    height?: number;
    duration?: number;
    tags?: string[];
    description?: string;
    thumbnailUrl?: string;
    usedCount?: number;
    checksum?: string;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

type SyncMediaTagsPushPayload = {
  tags: Array<{
    id: string;
    name?: string;
    color?: string;
    usageCount?: number;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

interface SyncPushResponse {
  synced?: any[];
  conflicts?: any[];
}

/** Of what the user can change. */
const contentOf = ({ name, tags, description, thumbnailUrl, url, usedCount }: Partial<DbMedia> | SyncMediaItem) =>
  JSON.stringify([name || '', tags ?? [], description || '', thumbnailUrl || '', url || '', usedCount || 0]);
const isSameContent = (entry: DbMedia, item: SyncMediaItem) => contentOf(entry) === contentOf(item);

class MediaSyncManager {
  private syncing = false;
  private startedAt = new Date(0);
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get mediaModule(): SyncModule {
    return getModuleByKey('media') || {
      key: 'media',
      name: 'Media',
      storageKey: 'cloudMediaLastSync'
    };
  }

  private get mediaStorageKey(): string {
    return this.mediaModule.storageKey;
  }

  private get mediaSyncInterval(): number {
    return this.mediaModule.syncInterval || 5 * 60_000;
  }

  private get mediaTagsModule(): SyncModule {
    return getModuleByKey('mediaTags') || {
      key: 'mediaTags',
      name: 'Media Tags',
      storageKey: 'cloudMediaTagsLastSync'
    };
  }

  private get mediaTagsStorageKey(): string {
    return this.mediaTagsModule.storageKey;
  }

  startInterval() {
    if (this.intervalId !== null) return;
    this.intervalId = startTimer('cloud', () => void this.syncAll(), this.mediaSyncInterval);
  }

  stopInterval() {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /**
   * 执行完整的双向同步 - 与其他同步管理器保持一致的接口
   */
  async syncAll(): Promise<ModuleSyncResult> {
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping media sync');
      return { status: 'skipped' };
    }
    return this.performSync();
  }

  async performSync(): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;
    try {

      // 同步媒体标签
      await this.performMediaTagsSync();

      // 同步媒体文件
      await this.performMediaSync();

      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('Media sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async performMediaSync() {
    try {
      const lastSyncIso = await this.getLastMediaSync();
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;
      // A change during the sync goes with the next one.
      this.startedAt = new Date();

      const allSent = await this.pushMediaChanges(lastSync);
      await this.pullMediaChanges();

      if (allSent) await this.setLastMediaSync(this.startedAt.toISOString());
    } catch (error) {
      debugLogger.warn('Media sync failed:', error);
      throw error;
    }
  }

  private async performMediaTagsSync() {
    try {
      const lastSyncIso = await this.getLastMediaTagsSync();
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;

      await this.pushMediaTagsChanges(lastSync);
      await this.pullMediaTagsChanges(lastSync);

      await this.setLastMediaTagsSync(new Date().toISOString());
    } catch (error) {
      debugLogger.warn('Media tags sync failed:', error);
      throw error;
    }
  }

  /** Returns false if a change was left out. */
  private async pushMediaChanges(lastSync?: Date): Promise<boolean> {
    try {
      const media = await db.media.toArray();
      const changed = media.filter(item => {
        if (!item.updatedAt) return true;
        if (!lastSync) return true;
        return item.updatedAt >= lastSync;
      });
      // The queue sends only what changed here. The whole entry could replace what another device changed meanwhile.
      const waits = await Promise.all(changed.map(({ id }) => changeWaits('media', String(id))));
      const dirty = changed.filter((_, index) => !waits[index]);
      const allSent = dirty.length === changed.length;

      if (dirty.length === 0) return allSent;

      const payload: SyncMediaPushPayload = {
        media: dirty.map(item => ({
          id: String(item.id ?? ''),
          name: item.name,
          originalName: item.originalName,
          type: item.type,
          size: item.size,
          url: item.url,
          localPath: item.localPath,
          mimeType: item.mimeType,
          chatId: item.chatId,
          messageId: item.messageId,
          width: item.width,
          height: item.height,
          duration: item.duration,
          tags: item.tags || [],
          description: item.description,
          thumbnailUrl: item.thumbnailUrl,
          usedCount: item.usedCount || 0,
          checksum: (item as any).checksum,
          updatedAt: (item.updatedAt ?? new Date()).toISOString(),
          version: item.version || 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('media');
      const response = await apiClient.request<SyncPushResponse, SyncMediaPushPayload>(
        '/user/sync/media',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      await this.applyRemoteMediaList(synced, deletedHere);
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('Media sync conflicts detected:', conflicts.length);
        await this.applyRemoteMediaList(conflicts, deletedHere);
      }
      return allSent;
    } catch (error) {
      debugLogger.warn('Failed to push media changes:', error);
      throw error;
    }
  }

  /**
   * The server says from when on the next pull asks, so the clocks of the devices do not matter. Another account with
   * the same WhatsApp number has other files, so it starts from the beginning.
   */
  private async pullMediaChanges() {
    try {
      const account = currentAccount();
      const cursor = (await db.settings.get(MEDIA_CURSOR_KEY))?.value;
      const since = cursor?.account === account ? cursor.since : undefined;
      const sinceParam = since ? `?since=${encodeURIComponent(since)}` : '';
      const deletedHere = watchDeletions('media');
      const response = await apiClient.request<{ media: SyncMediaItem[]; syncedAt?: string }>(`/user/sync/media${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.media ?? [];
      await this.applyRemoteMediaList(items, deletedHere);
      if (response.data?.syncedAt) {
        await db.settings.put({ key: MEDIA_CURSOR_KEY, value: { account, since: response.data.syncedAt }, updatedAt: new Date() });
      }
    } catch (error) {
      debugLogger.warn('Failed to pull media changes:', error);
      throw error;
    }
  }

  /**
   * Two devices that upload the same file at the same time both create an entry for it. The file is listed once here,
   * and the server deletes both entries together.
   */
  private async applyRemoteMediaList(items: SyncMediaItem[], deletedHere: DeletedHere) {
    // Whatever changed here. The file is gone, and only a new upload lists it again.
    await db.media.bulkDelete(items.filter(({ deleted }) => deleted).map(({ id }) => id));
    const localUrls = new Map((await db.media.toArray()).map(({ id, url }) => [url, id]));
    const deletedUrls = new Set<string>();
    for (const item of items) {
      if (item.url && await deletedHere(item.id)) deletedUrls.add(item.url);
    }
    for (const item of items) {
      if (item.deleted) continue;
      const listedAs = item.url ? localUrls.get(item.url) : undefined;
      if (item.url && !(await db.media.get(item.id)) && (listedAs || deletedUrls.has(item.url))) continue;
      await this.applyRemoteMedia(item, deletedHere);
      if (item.url) localUrls.set(item.url, item.id);
    }
  }

  private async applyRemoteMedia(item: SyncMediaItem, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await db.media.get(id);

    // 使用version字段来判断，而不是updatedAt时间戳
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (localVersion > remoteVersion) {
      // 本地版本更新，不覆盖
      debugLogger.log('Local version is newer, skipping remote media:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (!existing && await deletedHere(id)) return;

    // Two devices can count to the same version. What was changed here is in the cloud by now, unless it waits or is
    // newer than this sync, so the cloud has the changes of both.
    if (existing && localVersion === remoteVersion &&
      (isSameContent(existing, item) || !(existing.updatedAt <= this.startedAt) || await changeWaits('media', id))) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const record: DbMedia = {
      id: item.id,
      name: item.name ?? '',
      originalName: item.originalName ?? '',
      type: (item.type as any) ?? 'other',
      size: item.size ?? 0,
      url: item.url ?? '',
      localPath: item.localPath,
      mimeType: item.mimeType ?? '',
      chatId: item.chatId,
      messageId: item.messageId,
      width: item.width,
      height: item.height,
      duration: item.duration,
      tags: item.tags || [],
      description: item.description,
      thumbnailUrl: item.thumbnailUrl,
      usedCount: item.usedCount || 0,
      checksum: item.checksum,
      createdAt: remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      version: remoteVersion,
    };

    if (existing && localVersion === remoteVersion) {
      // An update without a new version would count as a change of this device.
      await db.transaction('rw', db.media, async () => {
        await db.media.delete(id);
        await db.media.add(record);
      });
    } else if (existing) {
      await dbUtils.updateMedia(id, record);
    } else {
      await dbUtils.createMedia(record);
    }
  }

  private async pushMediaTagsChanges(lastSync?: Date) {
    try {
      const mediaTags = await db.mediaTags.toArray();
      const dirty = mediaTags.filter(tag => {
        if (!tag.updatedAt) return true;
        if (!lastSync) return true;
        return tag.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncMediaTagsPushPayload = {
        tags: dirty.map(tag => ({
          id: String(tag.id ?? ''),
          name: tag.name,
          color: tag.color,
          usageCount: tag.usageCount || 0,
          updatedAt: (tag.updatedAt ?? new Date()).toISOString(),
          version: tag.version || 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('mediaTag');
      const response = await apiClient.request<SyncPushResponse, SyncMediaTagsPushPayload>(
        '/user/sync/media-tags',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        await this.applyRemoteMediaTag(item, deletedHere);
      }
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('Media tags sync conflicts detected:', conflicts.length);
        for (const item of conflicts) {
          await this.applyRemoteMediaTag(item, deletedHere);
        }
      }
    } catch (error) {
      debugLogger.warn('Failed to push media tags changes:', error);
      throw error;
    }
  }

  private async pullMediaTagsChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('mediaTag');
      const response = await apiClient.request<{ tags: SyncMediaTagItem[] }>(`/user/sync/media-tags${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.tags ?? [];
      for (const item of items) {
        await this.applyRemoteMediaTag(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull media tags changes:', error);
      throw error;
    }
  }

  private async applyRemoteMediaTag(item: SyncMediaTagItem, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await db.mediaTags.get(id);

    // 使用version字段来判断，而不是updatedAt时间戳
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (localVersion > remoteVersion) {
      // 本地版本更新，不覆盖
      debugLogger.log('Local version is newer, skipping remote media tag:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await db.mediaTags.delete(existing.id);
      }
      return;
    }

    if (!existing && await deletedHere(id)) return;

    if (existing && localVersion === remoteVersion) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const record: DbMediaTag = {
      id: item.id,
      name: item.name ?? '',
      color: item.color,
      usageCount: item.usageCount || 0,
      createdAt: remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      version: remoteVersion,
    };

    if (existing) {
      await dbUtils.updateMediaTag(item.id, record);
    } else {
      await dbUtils.addMediaTag(record);
    }
  }

  private async getLastMediaSync(): Promise<string | null> {
    const setting = await db.settings.get(this.mediaStorageKey);
    return setting?.value ?? null;
  }

  private async setLastMediaSync(value: string) {
    await settingService.setSetting(this.mediaStorageKey, value);
    // await db.settings.put({ key: this.mediaStorageKey, value, updatedAt: new Date() });
  }

  private async getLastMediaTagsSync(): Promise<string | null> {
    const setting = await db.settings.get(this.mediaTagsStorageKey);
    return setting?.value ?? null;
  }

  private async setLastMediaTagsSync(value: string) {
    await settingService.setSetting(this.mediaTagsStorageKey, value);
    // await db.settings.put({ key: this.mediaTagsStorageKey, value, updatedAt: new Date() });
  }
}

export const mediaSyncManager = new MediaSyncManager();