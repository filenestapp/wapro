import {dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbContact } from '../../types/whatsapp';
import { DefaultCustomData } from '../../utils/functions';
import { withoutBlockedText } from '../../utils/blockedContact';
import { apiClient } from '../apiClient';
import { watchAccount } from '../currentAccount';
import { refreshBlockedContacts } from './blockedContacts';
import { getModuleByKey, SyncModule } from '../syncTimeManager';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudContactsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

interface SyncResponseItem {
  id: string;
  payload?: {
    contactInfo?: DbContact['contactInfo'];
    customData?: DbContact['customData'];
    isActive?: boolean;
  };
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
}

type SyncContactPayload = {
  id: string;
  payload: {
    contactInfo?: DbContact['contactInfo'];
    customData?: DbContact['customData'];
    isActive?: boolean;
  };
  updatedAt: string;
  version: number;
  deleted: boolean;
};

type SyncPushRequest = { contacts: SyncContactPayload[] };

interface SyncPushResponse {
  synced?: SyncResponseItem[];
  conflicts?: SyncResponseItem[];
}

class ContactSyncManager {
  private syncing = false;
  private intervalId: number | null = null;

  private get module(): SyncModule {
    return getModuleByKey('contacts') || {
      key: 'contacts',
      name: 'Contacts',
      storageKey: 'cloudContactsLastSync',
      useDbUtils: true
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  private get syncInterval(): number {
    return this.module.syncInterval || 5 * 60_000;
  }
  startInterval() {
    if (this.intervalId !== null) {
      return;
    }
    this.intervalId = window.setInterval(() => {
      void this.syncAll();
    }, this.syncInterval);
  }

  stopInterval() {
    if (this.intervalId != null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /**
   * 执行完整的双向同步 - 与其他同步管理器保持一致的接口
   */
  async syncAll(): Promise<ModuleSyncResult> {
    return this.performSync();
  }

  async performSync(): Promise<ModuleSyncResult> {
    if (this.syncing) {
      return { status: 'skipped' };
    }
    this.syncing = true;
    try {
      const isSame = watchAccount();
      const mayPush = await refreshBlockedContacts();
      if (!isSame()) return { status: 'skipped' };
      const lastSyncIso = (await dbUtils.getSetting(this.storageKey, null)) as string | null;
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;

      if (mayPush) await this.pushChanges(lastSync);
      await this.pullChanges(lastSync);
      if (!mayPush) return { status: 'skipped' };

      await dbUtils.setSetting(this.storageKey, new Date().toISOString());
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('Contact sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const contacts = await dbUtils.getContacts();
      const dirty = contacts.filter(contact => {
        if (contact.version == null && contact.updatedAt == null) {
          return true;
        }
        if (!lastSync) {
          return true;
        }
        if (!contact.updatedAt) {
          return true;
        }
        return contact.updatedAt > lastSync;
      });

      if (dirty.length === 0) {
        return;
      }

      const payload: SyncPushRequest['contacts'] = dirty.map(contact => ({
        id: contact.id,
        payload: withoutBlockedText({
          contactInfo: contact.contactInfo,
          customData: contact.customData ?? DefaultCustomData(),
          isActive: contact.isActive !== false,
        }),
        updatedAt: (contact.updatedAt ?? new Date()).toISOString(),
        version: contact.version ?? 1,
        deleted: false,
      }));

      const deletedHere = watchDeletions('contact');
      const response = await apiClient.request<SyncPushResponse, SyncPushRequest>(
        '/user/sync/contacts',
        {
          method: 'POST',
          body: { contacts: payload },
          suppressErrorToast: true,
          skipWebSocket:true
        },
      );

      const synced = response.data?.synced ?? [];
      await Promise.all(synced.map(item => this.applyRemoteContact(item, deletedHere)));

      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('Contact sync conflicts detected:', conflicts.length);
        await Promise.all(conflicts.map(item => this.applyRemoteContact(item, deletedHere)));
      }
    } catch (error) {
      debugLogger.warn('Failed to push contact changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('contact');
      const response = await apiClient.request<{ contacts: SyncResponseItem[] }>(
        `/user/sync/contacts${sinceParam}`,
        { suppressErrorToast: true }
      );

      const items = response.data?.contacts ?? [];
      if (items.length === 0) {
        return;
      }

      for (const item of items) {
        await this.applyRemoteContact(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull contact changes:', error);
      throw error;
    }
  }

  private async applyRemoteContact(item: SyncResponseItem, deletedHere: DeletedHere) {
    if (!item.id) {
      return;
    }
    const existing = await dbUtils.getContact(item.id);

    // 使用version字段来判断，而不是updatedAt时间戳
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (existing && localVersion >= remoteVersion) {
      // 本地版本更新，不覆盖
      // debugLogger.log('Local version is newer, skipping remote contact:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing) {
        await dbUtils.deleteContact(item.id);
      }
      return;
    }

    if (!existing && await deletedHere(item.id)) return;

    if(localVersion === remoteVersion) return;

    const remoteInfo = item.payload?.contactInfo ?? existing?.contactInfo;
    if (!remoteInfo) {
      return;
    }
    // Another device may not know yet whom the user has blocked, and sends blocked contacts without their text.
    const contactInfo = existing ? {
      ...remoteInfo,
      isContactBlocked: existing.contactInfo?.isContactBlocked ?? (remoteInfo.isContactBlocked || undefined),
      ...(remoteInfo.preview ? { preview: withLocalText(remoteInfo.preview, existing.contactInfo?.preview) } : {}),
    } : remoteInfo;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const mergedCustom = mergeCustomData(item.payload?.customData, existing?.customData);
    mergedCustom.lastMessage = withLocalText(mergedCustom.lastMessage, existing?.customData?.lastMessage);

    const record: DbContact = {
      id: item.id,
      contactInfo,
      customData: mergedCustom,
      createdAt: existing?.createdAt ?? remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      isActive: item.payload?.isActive ?? existing?.isActive ?? true,
      version: remoteVersion,
    };

    await dbUtils.putContact({ ...existing, ...record });
  }
}

/** Keeps the text of a message that came back from the cloud without it. */
const withLocalText = <T extends { id?: string; body?: string } | undefined>(remote: T, local: T): T =>
  (remote && !remote.body && local?.body && remote.id === local.id ? { ...remote, body: local.body } : remote);

const mergeCustomData = (
  remote?: DbContact['customData'],
  local?: DbContact['customData']
): DbContact['customData'] => {
  const defaults = DefaultCustomData();
  return {
    ...defaults,
    ...(local ?? {}),
    ...(remote ?? {}),
  };
};

export const contactSyncManager = new ContactSyncManager();
