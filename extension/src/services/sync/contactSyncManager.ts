import { startTimer } from '../access';
import {dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbContact, WAContact } from '../../types/whatsapp';
import { DefaultCustomData } from '../../utils/functions';
import { withoutBlockedText } from '../../utils/blockedContact';
import { uploadsFrom } from '../../utils/groupSync';
import { typedNames, withoutUnsetMark } from '../../utils/ownContacts';
import { apiClient } from '../apiClient';
import { currentAccount, watchAccount } from '../currentAccount';
import { syncQueue } from '../dataProviders/syncQueue';
import { AUTOMATIC_CONTACT_FIELDS, isMessagePosition } from '../../utils/database/hooks';
import { refreshBlockedContacts } from './blockedContacts';
import { getModuleByKey, SyncModule } from '../syncTimeManager';
import type { ModuleSyncResult } from '../appStartupManager';
import { noteInCloud } from './cloudDeletedContacts';
import { forgetSkipped, skippedKey, skippedOf } from './skippedContacts';
import { changeWaits, waitingChanges, watchDeletions, type DeletedHere } from './deletedHere';

const LEFT_OUT_KEY = 'cloudContactsLeftOut';
export const CONTACTS_CHANGED_EVENT = 'contacts:changed';
// const LAST_SYNC_KEY = 'cloudContactsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

/** The server takes the content of a contact in `payload`, but answers without it. */
interface SyncResponseItem {
  id: string;
  contactInfo?: DbContact['contactInfo'];
  customData?: DbContact['customData'];
  isActive?: boolean;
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
  /** Contacts that wait for a change of this device. The next sync uploads them, and gets what the cloud has. */
  private leftOut = new Set<string>();
  private changedHere = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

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
    this.intervalId = startTimer('cloud', () => {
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

      // Also the edits that were made while Cloud Sync was off.
      if (mayPush) await syncQueue.processQueue();
      if (!isSame()) return { status: 'skipped' };
      const leftOut = new Set((await dbUtils.getSetting(LEFT_OUT_KEY, null)) as string[] | null);
      this.leftOut = new Set();
      if (mayPush) await this.pushChanges(lastSync, leftOut);
      await this.pullChanges(lastSync);
      if (!mayPush) return { status: 'skipped' };
      if (isSame()) await this.pushSkipped(isSame);

      if (leftOut.size || this.leftOut.size) await dbUtils.setSetting(LEFT_OUT_KEY, [...this.leftOut]);
      await dbUtils.setSetting(this.storageKey, new Date().toISOString());
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('Contact sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
      this.announce();
    }
  }

  /** So that an open page shows it. */
  private announce() {
    if (this.changedHere) window.dispatchEvent(new CustomEvent(CONTACTS_CHANGED_EVENT));
    this.changedHere = false;
  }

  /** One contact, without waiting for the next sync. */
  async syncContact(id: string): Promise<void> {
    try {
      const isSame = watchAccount();
      if (!(await refreshBlockedContacts()) || !isSame()) return;
      const contact = !(await changeWaits('contact', id)) && await dbUtils.getContact(id, false);
      if (contact && isSame()) await this.push([contact]);
    } catch (error) {
      debugLogger.warn('Failed to sync a contact:', error);
    } finally {
      this.announce();
    }
  }

  private async pushChanges(lastSync: Date | undefined, leftOut: Set<string>) {
    try {
      // A change that waits is sent by itself. The whole contact would replace what others changed in the cloud.
      const waits = await waitingChanges('contact');
      const contacts = await dbUtils.getContacts();
      const dirty = contacts.filter(contact => {
        if (waits(contact.id)) {
          this.leftOut.add(contact.id);
          return false;
        }
        if (leftOut.has(contact.id)) {
          return true;
        }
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

      if (dirty.length > 0) await this.push(dirty);
    } catch (error) {
      debugLogger.warn('Failed to push contact changes:', error);
      throw error;
    }
  }

  /** Names and the like that an import could not upload. By now the contact here has the version of the cloud. */
  private async pushSkipped(isSame: () => boolean) {
    const key = skippedKey();
    for (const reported of skippedOf(key)) {
      if (await changeWaits('contact', reported.id)) continue;
      const contact = await dbUtils.getContact(reported.id, false);
      if (!isSame()) return;
      if (contact) {
        const { hasChat, pin, spam, preview, isManual, isContactBlocked, profilePicThumb } = contact.contactInfo;
        const contactInfo = { ...reported, hasChat, pin, spam, preview, isManual, isContactBlocked, profilePicThumb };
        await dbUtils.syncWhatsAppContacts([contactInfo]);
        this.changedHere = true;
        const saved = await dbUtils.getContact(reported.id, false);
        if (saved && isSame()) await this.push([saved]);
      }
      forgetSkipped(key, reported);
    }
  }

  private async push(contacts: DbContact[]) {
    const payload: SyncPushRequest['contacts'] = await Promise.all(contacts.map(async contact => ({
      id: contact.id,
      payload: withoutBlockedText({
        contactInfo: withoutUnsetMark(contact.contactInfo),
        customData: contact.customData ?? DefaultCustomData(),
        isActive: contact.isActive !== false,
      }, contact.contactInfo?.isContactBlocked, await uploadsFrom(contact.id)),
      updatedAt: (contact.updatedAt ?? new Date()).toISOString(),
      version: contact.version ?? 1,
      deleted: false,
    })));

    const deletedHere = watchDeletions('contact');
    const account = currentAccount();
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
    const conflicts = response.data?.conflicts ?? [];
    for (const { id, deleted } of [...synced, ...conflicts]) noteInCloud(account, id, !!deleted);
    await Promise.all(synced.map(item => this.applyRemoteContact(item, deletedHere)));

    if (conflicts.length > 0) {
      debugLogger.warn('Contact sync conflicts detected:', conflicts.length);
      await Promise.all(conflicts.map(item => this.applyRemoteContact(item, deletedHere)));
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('contact');
      const account = currentAccount();
      const response = await apiClient.request<{ contacts: SyncResponseItem[] }>(
        `/user/sync/contacts${sinceParam}`,
        { suppressErrorToast: true }
      );

      const items = response.data?.contacts ?? [];
      for (const { id, deleted } of items) noteInCloud(account, id, !!deleted);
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
      // The mark is no edit, so it does not raise the version.
      if (!item.deleted && isAddedElsewhere(item.contactInfo, existing.contactInfo)) {
        await dbUtils.putContact({ ...existing, contactInfo: { ...existing.contactInfo, ...typedNames(item.contactInfo), isManual: true } });
        this.changedHere = true;
      }
      // 本地版本更新，不覆盖
      // debugLogger.log('Local version is newer, skipping remote contact:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    // An edit of this device still has to reach the cloud.
    if (existing && await changeWaits('contact', item.id)) {
      this.leftOut.add(item.id);
      return;
    }

    if (item.deleted) {
      if (existing) {
        await dbUtils.deleteContact(item.id);
        this.changedHere = true;
      }
      return;
    }

    if (!existing && await deletedHere(item.id)) return;

    if(localVersion === remoteVersion) return;

    const remoteInfo = item.contactInfo ?? existing?.contactInfo;
    if (!remoteInfo) {
      return;
    }
    // Another device may not know yet whom the user has blocked, and sends blocked contacts without their text.
    const contactInfo = existing ? {
      ...remoteInfo,
      isContactBlocked: existing.contactInfo?.isContactBlocked ?? (remoteInfo.isContactBlocked || undefined),
      ...(remoteInfo.preview ? { preview: newerPreview(remoteInfo.preview, existing.contactInfo?.preview) } : {}),
      ...ownChatState(existing.contactInfo, remoteInfo),
      isManual: existing.contactInfo?.isManual || isAddedElsewhere(remoteInfo, existing.contactInfo),
    } : remoteInfo;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const mergedCustom = mergeCustomData(item.customData, existing?.customData);
    const local = existing?.customData;
    if (existing) {
      // The statistics of this device go on from here.
      for (const field of [...AUTOMATIC_CONTACT_FIELDS].filter(isMessagePosition)) (mergedCustom as any)[field] = (local as any)?.[field];
    }
    if ((local?.lastMessageTimestamp ?? 0) > (mergedCustom.lastMessageTimestamp ?? 0)) {
      mergedCustom.lastMessage = local!.lastMessage;
      mergedCustom.lastMessageTimestamp = local!.lastMessageTimestamp;
    } else {
      mergedCustom.lastMessage = withLocalText(mergedCustom.lastMessage, local?.lastMessage);
    }

    const record: DbContact = {
      id: item.id,
      contactInfo,
      customData: mergedCustom,
      createdAt: existing?.createdAt ?? remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      isActive: item.isActive ?? existing?.isActive ?? true,
      version: remoteVersion,
    };

    await dbUtils.putContact({ ...existing, ...record });
    this.changedHere = true;
  }
}

/** Keeps the text of a message that came back from the cloud without it. */
const withLocalText = <T extends { id?: string; body?: string } | undefined>(remote: T, local: T): T =>
  (remote && !remote.body && local?.body && remote.id === local.id ? { ...remote, body: local.body } : remote);

/** Added by hand on another device. That matters until there is a chat or the number is saved on the phone. */
const isAddedElsewhere = (remote?: WAContact, local?: WAContact): boolean =>
  !!remote?.isManual && !local?.isManual && !local?.hasChat && !local?.isMyContact;

/** This device reads its chats itself. The cloud can have what another device knew before. */
const ownChatState = (local?: WAContact, remote?: WAContact): Partial<WAContact> => (local?.hasChat === undefined ? {} : {
  hasChat: local.hasChat,
  pin: local.pin,
  spam: local.spam,
  preview: local.hasChat && remote?.preview ? newerPreview(remote.preview, local.preview) : local.preview,
});

/** The cloud may not have the newest message yet. */
const newerPreview = (remote: any, local: any) =>
  ((local?.t ?? 0) > (remote?.t ?? 0) ? local : withLocalText(remote, local));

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
