import type { CampaignChange, CampaignChangeOptions, CampaignUpdatePayload, DataProvider } from './types';
import { debugLogger } from '../../utils/debug';
import { localDataProvider } from './localProvider';
import { remoteDataProvider } from './remoteProvider';
import { errorText, isRefused, isSettled, syncQueue } from './syncQueue';
import { onlyRefused, sameAccount } from './ownRequests';
import { queuedOperation } from './queuedOperation';
import { authService } from '../authService';
import { flowState, pluginState, templateState, watchChoices } from '../sync/sharedNotes';
import { isCloudSyncEnabled, isCloudSyncTurnedOn } from '../syncTimeManager';
import { isCloudSyncRefusal, planAllowsCloudWrite } from '../billingService';
import { todoSyncManager } from '../sync/todoSyncManager';
import { currentAccount, currentUser, isAccount, userOfAccount } from '../currentAccount';
import { lastAccount, rememberAccount } from '../lastAccount';
import { getCurrentDatabase } from '../../utils/database';
import { personFields } from '../../utils/database/hooks';
import { changeStarts, changeWaits, deletionStarts, noteDeletedHere, watchDeletion } from '../sync/deletedHere';
import { noteDeletion, ownerOf } from '../sync/todoSyncState';
import { contactSyncManager } from '../sync/contactSyncManager';
import type { ContactUpdateOptions } from './types';
import type { DbContact, WAContact } from '../../types/whatsapp';

interface SendOptions {
  /** Who made the change, and where it was saved. The account can change during the check and the request. */
  owner?: { account: string; database: ReturnType<typeof getCurrentDatabase> };
  /** What waits until Cloud Sync is on or in the plan again. Without it the change stays on this device only. */
  whenOff?: any;
}
const presentOwner = () => ({ account: currentAccount(), database: getCurrentDatabase() });
/** Edits of a contact that are made while signed out wait for the one who was signed in. */
const ownerOfEdit = async () => {
  const owner = presentOwner();
  if (!isAccount(owner.account)) return { ...owner, account: await lastAccount() ?? owner.account };
  void rememberAccount();
  return owner;
};

/**
 * 混合数据提供者 - 实现本地优先，远程同步的策略
 *
 * 核心策略：
 * 1. 默认使用localProvider进行数据操作
 * 2. 所有数据变更异步同步到remoteProvider
 * 3. 同步失败时放入失败队列，定时重试
 */
export class HybridDataProvider implements DataProvider {
  private isOnline: boolean = true;
  private syncEnabled: boolean = true;
  // private cloudSyncEnabled: boolean = true;

  constructor() {
    // 监听在线状态变化
    this.initNetworkMonitoring();
    // this.checkCloudSyncEnabled();
  }

  // private async checkCloudSyncEnabled() {
  //   this.cloudSyncEnabled = await isCloudSyncEnabled();
  // }

  // public setCloudSyncEnabled(enabled: boolean): void {
  //   this.cloudSyncEnabled = enabled;
  // }

  /**
   * 设置在线状态
   */
  public setOnlineStatus(isOnline: boolean): void {
    const wasOffline = !this.isOnline;
    this.isOnline = isOnline;

    if (wasOffline && isOnline) {
      // 网络恢复时，处理失败队列
      this.processFailedQueue();
      todoSyncManager.retryNow();
    }
  }

  /**
   * 启用/禁用同步
   */
  public setSyncEnabled(enabled: boolean): void {
    this.syncEnabled = enabled;
    if (!enabled) todoSyncManager.cancelRetry();
  }

  /**
   * 初始化网络监控
   */
  private initNetworkMonitoring() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.setOnlineStatus(true));
      window.addEventListener('offline', () => this.setOnlineStatus(false));
      this.setOnlineStatus(navigator.onLine);
    }
  }

  /** Whether a change can go to the cloud now. Otherwise it waits. */
  private maySendNow(): boolean {
    return this.syncEnabled && this.isOnline && authService.isNumberConfirmed();
  }

  /** Whether a change of this type goes to the cloud at all. */
  private async mayWrite(operationType: string, entityType: string, entityId?: any): Promise<boolean> {
    if (!authService.isAuthenticated()) {
      debugLogger.log('User is not authenticated, skipping cloud sync', entityType, operationType, entityId);
      return false;
    }
    // The plan first: the account can change while the setting is read.
    if (!planAllowsCloudWrite(operationType, entityType) || !(await isCloudSyncTurnedOn())) {
      debugLogger.warn('Cloud sync is disabled, skipping sync', entityType, operationType, entityId);
      return false;
    }
    return true;
  }

  /**
   * 异步同步数据到远程
   */
  private async syncToRemote<T>(
    operation: () => Promise<T>,
    operationType: string,
    entityType: string,
    entityId?: any,
    /** What `queuedOperation` needs to send the change later. */
    payload?: any,
    options?: SendOptions
  ): Promise<void> {
    // At once, or a sync that runs already could add the record again.
    const deletionEnds = operationType === 'delete' ? deletionStarts(currentAccount(), entityType, entityId) : undefined;
    if (operationType === 'delete') noteDeletedHere(options?.owner?.account ?? currentAccount(), entityType, entityId);
    try {
      await this.sendOrQueue(operation, operationType, entityType, entityId, payload, options);
    } finally {
      deletionEnds?.();
    }
  }

  private async sendOrQueue<T>(
    operation: () => Promise<T>,
    operationType: string,
    entityType: string,
    entityId?: any,
    payload?: any,
    { owner = presentOwner(), whenOff }: SendOptions = {}
  ): Promise<void> {
    // The time is taken here, because a request can fail after a newer change was queued.
    const change = { ...owner, operationType, entityType, entityId, timestamp: syncQueue.nextTimestamp() };
    const wasDeleted = watchDeletion(owner.account, entityType, entityId);
    const wait = (lastError: string, refused = false, rest = payload) => {
      // The record can be here again, for example from WhatsApp. The change is not about that one.
      if (operationType !== 'delete' && wasDeleted()) return syncQueue.noteFailed(change, rest);
      const queued = queuedOperation({ operationType, entityType, payload: rest });
      if (!queued) {
        debugLogger.warn('Not queued:', operationType, entityType);
        return;
      }
      return syncQueue.addToQueue({
        ...change,
        id: authService.generateUniqueId('syncQueue'),
        operation: queued,
        lastError,
        refused
      }, rest);
    };

    if (!(await this.mayWrite(operationType, entityType, entityId))) {
      // The file of a deleted entry would take storage for good, so the deletion waits until Cloud Sync is on again.
      if (operationType === 'delete' && entityType === 'media' && authService.isAuthenticated() && !(await isCloudSyncTurnedOn())) {
        return wait('Cloud Sync is off');
      }
      if (whenOff) await wait('Cloud Sync is off', false, whenOff);
      // The older changes would be sent later with what a new record of the same ID has.
      // A deletion that waits still has to reach the cloud, which knows nothing of this one.
      if (operationType === 'delete') await syncQueue.dropOlder(change, true);
      return;
    }

    // An older change of the same record must arrive first, or it would replace this one later.
    const behindOlder = await syncQueue.mustWait(change);
    const changed = owner.account !== currentAccount() || owner.database !== getCurrentDatabase();
    if (changed || !this.maySendNow()) {
      // 离线或禁用同步时，将操作加入队列（包含payload用于恢复）
      // The contact here can change before the change is sent.
      const rest = changed && entityType === 'contact' && operationType !== 'delete' ? { ...payload, own: true } : payload;
      await wait(changed ? 'The account changed' : 'Offline or sync disabled', false, rest);
      return;
    }
    if (behindOlder) {
      await wait('An older change is waiting');
      void syncQueue.processQueue(true);
      return;
    }

    const sendingEnds = syncQueue.sendingStarts({ ...change, payload });
    try {
      await operation();
      if (operationType === 'delete') await syncQueue.dropOlder(change);
    } catch (error) {
      debugLogger.warn(`Failed to sync ${operationType} ${entityType}:`, error);
      if (await isCloudSyncRefusal(error)) {
        if (whenOff) await wait('Cloud Sync is off', false, whenOff);
        return;
      }
      if (isSettled(operationType, error)) {
        if (operationType === 'delete') await syncQueue.dropOlder(change);
        return;
      }
      // 同步失败，加入队列（包含payload用于恢复）
      await wait(errorText(error), isRefused(error), onlyRefused(payload, error));
    } finally {
      sendingEnds();
    }
  }

  /**
   * Call before the user changes shared templates, Flows or plugins, and the result after it: it notes what the user
   * turned on or off (see sharedNotes.ts).
   */
  private async watchChoices(kind: Parameters<typeof watchChoices>[0], ids: unknown[]): Promise<() => Promise<void>> {
    const failed = (error: unknown) => { debugLogger.warn('The choice for a shared item was not saved:', error); };
    const choices = await watchChoices(kind, ids).catch(failed);
    return async () => {
      if (!choices) return;
      await choices().then(settings => Promise.all(settings.map(({ key, value }) => this.settings.set(key, value)))).catch(failed);
    };
  }

  /**
   * 处理失败队列
   */
  private async processFailedQueue() {
    if (!this.isOnline) return;

    await syncQueue.processQueue();
  }

  // Contacts
  contacts = {
    list: async (filter?: any) => {
      return localDataProvider.contacts.list(filter);
    },

    get: async (id: string): Promise<DbContact | null> => {
      return localDataProvider.contacts.get(id);
    },

    /** Afterwards the contact is not here any more if it was deleted in the cloud. */
    refresh: async (id: string): Promise<void> => {
      if (!this.maySendNow() || !(await this.mayWrite('sync', 'contacts', id)) || await changeWaits('contact', id)) return;
      await contactSyncManager.syncContact(id);
    },

    create: async (contact: any) => {
      const owner = await ownerOfEdit();
      const ends = changeStarts(owner.account, 'contact', contact.id);
      try {
        const result = await localDataProvider.contacts.create(contact);
        // 异步同步到远程
        await this.syncToRemote(
          () => remoteDataProvider.contacts.create(contact),
          'create',
          'contact',
          result.id,
          result,
          { owner, whenOff: contact.contactInfo?.isManual && result }
        );

        return result;
      } finally {
        ends();
      }
    },

    update: async (id: string, payload: any, contactInfo?: WAContact, { keepDeleted }: ContactUpdateOptions = {}): Promise<any> => {
      const still = sameAccount();
      const owner = await ownerOfEdit();
      const ends = changeStarts(owner.account, 'contact', id);
      try {
        await syncQueue.keepWaitingValues(id, owner.account);
        const before = await localDataProvider.contacts.get(id);
        still();
        const former = { version: before?.version ?? 0, customTags: before?.customData?.customTags ?? [] };
        const result = await localDataProvider.contacts.update(id, payload);
        if (!result) {
          return null;
        }

        // 异步同步到远程
        const fields = personFields(payload).filter(field => JSON.stringify(payload[field]) !== JSON.stringify((before?.customData as any)?.[field]));
        await this.syncToRemote(
          () => remoteDataProvider.contacts.update(id, payload, contactInfo, { former, keepDeleted }),
          'update',
          'contact',
          id,
          { id, payload, contactInfo, former, keepDeleted },
          { owner, whenOff: fields.length > 0 && { id, payload: Object.fromEntries(fields.map(field => [field, payload[field]])), former, keepDeleted } }
        );
      } finally {
        ends();
      }
    },

    delete: async (id: string) => {
      const existing = await localDataProvider.contacts.get(id);
      if(!existing) {
        return;
      }
      const owner = await ownerOfEdit();
      await syncQueue.keepWaitingValues(id, owner.account);
      await localDataProvider.contacts.delete(id);

      // 异步同步到远程
      await this.syncToRemote(
        () => remoteDataProvider.contacts.delete(id),
        'delete',
        'contact',
        id,
        { id },
        { owner }
      );
    },

    syncWhatsAppContacts: async (contacts: any, options?: any) => {
      // 先执行本地同步
      const result = await localDataProvider.contacts.syncWhatsAppContacts(contacts, options);

      // 异步同步到远程（不等待完成）
      this.syncToRemote(
        () => remoteDataProvider.contacts.syncWhatsAppContacts(contacts, options),
        'sync',
        'contacts',
        `contacts:${Array.isArray(contacts) ? contacts.length : 0}`,
        // The progress callback cannot be stored.
        { contacts, options: { batchSize: options?.batchSize } }
      ).catch(error => {
        debugLogger.warn('[HybridProvider] Background remote sync failed:', error);
      });

      // 立即返回本地同步结果
      return result;
    }
  };

  // Knowledge
  knowledge = {
    list: async () => {
      return localDataProvider.knowledge.list();
    },

    create: async (payload: any) => {
      const result = await localDataProvider.knowledge.create(payload);
      await this.syncToRemote(
        () => remoteDataProvider.knowledge.create(result),
        'create',
        'knowledge',
        result.id,
        result
      );

      return result;
    },

    update: async (id: string, payload: any) => {
      const result = await localDataProvider.knowledge.update(id, payload);

      if (!result) return result;
      const body = {
        title: result?.title,
        answer: result?.answer,
        answerType: result?.answerType,
        workflowId: result?.workflowId,
        tags: result?.tags,
        updatedAt: result?.updatedAt?.toISOString(),
        version: result?.version
      };
      await this.syncToRemote(
        () => remoteDataProvider.knowledge.update(id, body),
        'update',
        'knowledge',
        id,
        { id, payload: body }
      );

      return result;
    },

    delete: async (id: string) => {
      await localDataProvider.knowledge.delete(id);

      await this.syncToRemote(
        () => remoteDataProvider.knowledge.delete(id),
        'delete',
        'knowledge',
        id,
        { id }
      );
    },

    bulkUpsert: async (entries: any[]) => {
      entries.forEach(entry => {
        if (!entry.id) {
          entry.id = authService.generateUniqueId('knowledge');
        }
      });
      const { addedIds, updatedIds } = await localDataProvider.knowledge.bulkUpsert(entries);
      entries.forEach(entry => {
        if (updatedIds.includes(entry.id)) {
          entry.isUpdate = true;
        }
      });
      await this.syncToRemote(
        () => remoteDataProvider.knowledge.bulkUpsert(entries),
        'bulkUpsert',
        'knowledge',
        undefined,
        { entries }
      );

      return { addedIds, updatedIds };
    }
  };

  // Messages
  messages = {
    list: async () => {
      return localDataProvider.messages.list();
    },

    create: async (payload: any) => {
      const result = await localDataProvider.messages.create(payload);
      payload.id = result.id;
      await this.syncToRemote(
        () => remoteDataProvider.messages.create(payload),
        'create',
        'message',
        result.id,
        result
      );

      return result;
    },

    update: async (id: string, payload: any) => {
      const noteChoices = await this.watchChoices(templateState, [id]);
      const result = await localDataProvider.messages.update(id, payload);
      const noted = noteChoices();

      await this.syncToRemote(
        () => remoteDataProvider.messages.update(id, payload),
        'update',
        'message',
        id,
        { id, payload }
      );
      await noted;

      return result;
    },

    delete: async (id: string) => {
      const noteChoices = await this.watchChoices(templateState, [id]);
      await localDataProvider.messages.delete(id);
      const noted = noteChoices();

      await this.syncToRemote(
        () => remoteDataProvider.messages.delete(id),
        'delete',
        'message',
        id,
        { id }
      );
      await noted;
    },

    bulkUpsert: async (messages: any[]) => {
      messages.forEach(message => {
        if (!message.id) {
          message.id = authService.generateUniqueId('message');
        }
      });
      const noteChoices = await this.watchChoices(templateState, messages.map(({ id }) => id));
      const result = await localDataProvider.messages.bulkUpsert(messages);
      const noted = noteChoices();

      await this.syncToRemote(
        () => remoteDataProvider.messages.bulkUpsert(messages),
        'bulkUpsert',
        'messages',
        undefined,
        { messages }
      );
      await noted;

      return result;
    }
  };

  // Todos
  todos = {
    list: async () => {
      return localDataProvider.todos.list();
    },

    create: async (payload: any) => {
      const result = await localDataProvider.todos.create(payload);
      payload.id = result.id;
      await this.uploadTodos([result.id!]);
      return result;
    },

    update: async (id: string, payload: any) => {
      const result = await localDataProvider.todos.update(id, payload);
      if (result) await this.uploadTodos([id]);
      return result;
    },

    delete: async (id: string) => {
      const ended = noteDeletion(id);
      // The account can change during the check.
      const signedIn = currentUser();
      const database = getCurrentDatabase();
      try {
        const mayWrite = await this.mayWrite('delete', 'todo', id);
        const owner = ownerOf(await database.todos.get(id));
        const user = owner ? userOfAccount(owner) : signedIn;
        // Signed out, without Cloud Sync, or a to-do of another user on this number.
        const later = !mayWrite || user !== signedIn;
        if (later && !owner) {
          // The cloud never had it.
          await localDataProvider.todos.delete(id);
          return;
        }
        // Kept until the cloud confirms it, also when the panel closes now.
        const queueId = authService.generateUniqueId('syncQueue');
        const operation = () => todoSyncManager.sendDeletion(id, user);
        await syncQueue.addToQueue(
          { id: queueId, database, operation, operationType: 'delete', entityType: 'todo', entityId: id, timestamp: syncQueue.nextTimestamp() },
          { id, user }
        );
        await localDataProvider.todos.delete(id);
        if (later || !this.maySendNow()) return;
        try {
          await operation();
        } catch (error) {
          debugLogger.warn('Failed to delete a to-do in the cloud:', error);
          if (!(await isCloudSyncRefusal(error))) return;
        }
        await syncQueue.removeFromQueue(queueId);
      } finally {
        ended();
      }
    },

    bulkUpsert: async (todos: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.todos.bulkUpsert(todos);
      await this.uploadTodos([...addedIds, ...updatedIds]);
      return { addedIds, updatedIds };
    }
  };

  /**
   * To-dos are not queued. A to-do that did not reach the cloud stays marked in the database, and the next sync
   * compares it with the changes of other devices before it sends it.
   */
  private async uploadTodos(ids: string[]): Promise<void> {
    if (ids.length === 0 || !this.syncEnabled || !(await this.mayWrite('update', 'todo', ids))) return;
    if (!this.maySendNow()) {
      todoSyncManager.syncSoon();
      return;
    }
    try {
      await todoSyncManager.upload(ids);
    } catch (error) {
      debugLogger.warn('Failed to upload to-dos:', error);
      if (!(await isCloudSyncRefusal(error))) todoSyncManager.syncSoon();
    }
  }

  // Campaigns
  campaigns = {
    list: async () => {
      return localDataProvider.campaigns.list();
    },

    get: async (id: string) => {
      return localDataProvider.campaigns.get(id);
    },

    create: async (payload: any) => {
      const result = await localDataProvider.campaigns.create(payload);
      await this.syncToRemote(
        () => remoteDataProvider.campaigns.create(result),
        'create',
        'campaign',
        result.id,
        result
      );

      return result;
    },

    update: async (id: string, payload: any) => {
      const result = await localDataProvider.campaigns.update(id, payload);

      await this.syncToRemote(
        () => remoteDataProvider.campaigns.update(id, payload),
        'update',
        'campaign',
        id,
        { id, payload }
      );

      return result;
    },

    change: async (id: string, change: CampaignChange, options: CampaignChangeOptions = {}) => {
      let patch: ReturnType<CampaignChange>;
      const result = await localDataProvider.campaigns.change(id, campaign => (patch = change(campaign)), options);
      if (!patch || options.localOnly) return result;

      const { runId: _runId, updatedAt: _updatedAt, ...payload } = patch;
      await this.syncToRemote(
        () => remoteDataProvider.campaigns.update(id, payload as CampaignUpdatePayload),
        'update',
        'campaign',
        id,
        { id, payload }
      );

      return result;
    },

    delete: async (id: string) => {
      await localDataProvider.campaigns.delete(id);

      await this.syncToRemote(
        () => remoteDataProvider.campaigns.delete(id),
        'delete',
        'campaign',
        id,
        { id }
      );
    },

    start: async (id: string) => {
      const result = await localDataProvider.campaigns.start(id);

      await this.syncToRemote(
        () => remoteDataProvider.campaigns.start(id),
        'start',
        'campaign',
        id,
        { id }
      );

      return result;
    },

    pause: async (id: string) => {
      const result = await localDataProvider.campaigns.pause(id);

      await this.syncToRemote(
        () => remoteDataProvider.campaigns.pause(id),
        'pause',
        'campaign',
        id,
        { id }
      );

      return result;
    },

    resume: async (id: string) => {
      const result = await localDataProvider.campaigns.resume(id);

      await this.syncToRemote(
        () => remoteDataProvider.campaigns.resume(id),
        'resume',
        'campaign',
        id,
        { id }
      );

      return result;
    },

    cancel: async (id: string) => {
      const result = await localDataProvider.campaigns.cancel(id);

      await this.syncToRemote(
        () => remoteDataProvider.campaigns.cancel(id),
        'cancel',
        'campaign',
        id,
        { id }
      );

      return result;
    },

    bulkUpsert: async (campaigns: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.campaigns.bulkUpsert(campaigns);

      campaigns.forEach(campaign => {
        if (updatedIds.includes(campaign.id)) {
          campaign.isUpdate = true;
        }
      });
      await this.syncToRemote(
        () => remoteDataProvider.campaigns.bulkUpsert(campaigns),
        'bulkUpsert',
        'campaigns',
        undefined,
        { campaigns }
      );

      return { addedIds, updatedIds };
    }
  };

  // Settings
  settings = {
    list: async () => {
      return localDataProvider.settings.list();
    },

    get: async (key: string) => {
      return localDataProvider.settings.get(key);
    },

    set: async (key: string, value: any) => {
      const result = await localDataProvider.settings.set(key, value);

      await this.syncToRemote(
        () => remoteDataProvider.settings.set(key, value),
        'set',
        'setting',
        key,
        { key, value }
      );

      return result;
    },

    delete: async (key: string) => {
      await localDataProvider.settings.delete(key);

      await this.syncToRemote(
        () => remoteDataProvider.settings.delete(key),
        'delete',
        'setting',
        key,
        { key }
      );
    },

    bulkUpsert: async (settings: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.settings.bulkUpsert(settings);
      await this.syncToRemote(
        () => remoteDataProvider.settings.bulkUpsert(settings),
        'bulkUpsert',
        'settings',
        undefined,
        { settings }
      );

      return { addedIds, updatedIds };
    }
  };

  // TimeBasedReplies
  timeBasedReplies = {
    list: async () => {
      return localDataProvider.timeBasedReplies.list();
    },

    get: async (id: string) => {
      return localDataProvider.timeBasedReplies.get(id);
    },

    create: async (payload: any) => {
      const result = await localDataProvider.timeBasedReplies.create(payload);
      payload.id = result.id;
      await this.syncToRemote(
        () => remoteDataProvider.timeBasedReplies.create({
          id: result.id,
          name: result?.name,
          startTime: result?.startTime,
          endTime: result?.endTime,
          message: result?.message,
          daysOfWeek: result?.daysOfWeek,
          enabled: result?.enabled,
          version: result?.version
        }),
        'create',
        'timeBasedReply',
        result.id,
        result
      );

      return result;
    },

    update: async (id: string, payload: any) => {
      const result = await localDataProvider.timeBasedReplies.update(id, payload);
      if (!result) {
        throw new Error('Failed to update time-based reply');
      }

      const body = {
        name: result?.name,
        startTime: result?.startTime,
        endTime: result?.endTime,
        message: result?.message,
        daysOfWeek: result?.daysOfWeek,
        enabled: result?.enabled,
        version: result?.version
      };
      await this.syncToRemote(
        () => remoteDataProvider.timeBasedReplies.update(id, body),
        'update',
        'timeBasedReply',
        id,
        { id, payload: body }
      );

      return result;
    },

    delete: async (id: string) => {
      await localDataProvider.timeBasedReplies.delete(id);

      await this.syncToRemote(
        () => remoteDataProvider.timeBasedReplies.delete(id),
        'delete',
        'timeBasedReply',
        id,
        { id }
      );
    },

    getActive: async () => {
      return localDataProvider.timeBasedReplies.getActive();
    },

    bulkUpsert: async (replies: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.timeBasedReplies.bulkUpsert(replies);

      replies.forEach(reply => {
        if (updatedIds.includes(reply.id)) {
          reply.isUpdate = true;
        }
      })
      await this.syncToRemote(
        () => remoteDataProvider.timeBasedReplies.bulkUpsert(replies),
        'bulkUpsert',
        'timeBasedReplies',
        undefined,
        { replies }
      );

      return { addedIds, updatedIds };
    }
  };

  // Actions
  actions = {
    list: async () => {
      return localDataProvider.actions.list();
    },

    listFrontend: async () => {
      return localDataProvider.actions.listFrontend();
    },

    get: async (id: string) => {
      return localDataProvider.actions.get(id);
    },

    create: async (payload: any) => {
      const result = await localDataProvider.actions.create(payload);
      payload.id = result.id;
      await this.syncToRemote(
        () => remoteDataProvider.actions.create(payload),
        'create',
        'action',
        result.id,
        result
      );

      return result;
    },

    update: async (id: string, payload: any) => {
      const noteChoices = await this.watchChoices(flowState, [id]);
      const result = await localDataProvider.actions.update(id, payload);
      const noted = noteChoices();

      const body = {
        name: result?.name,
        action: result?.action,
        checked: result?.checked,
        icon: result?.icon,
        label: result?.label,
        description: result?.description,
        priority: result?.priority,
        version: result?.version,
        updatedAt: result?.updatedAt?.toISOString(),
      };
      await this.syncToRemote(
        () => remoteDataProvider.actions.update(id, body),
        'update',
        'action',
        id,
        { id, payload: body }
      );
      await noted;

      return result;
    },

    delete: async (id: string) => {
      const noteChoices = await this.watchChoices(flowState, [id]);
      await localDataProvider.actions.delete(id);
      const noted = noteChoices();

      await this.syncToRemote(
        () => remoteDataProvider.actions.delete(id),
        'delete',
        'action',
        id,
        { id }
      );
      await noted;
    },

    getDefaults: async () => {
      return localDataProvider.actions.getDefaults();
    },

    bulkUpsert: async (actions: any[]) => {
      actions.forEach(action => {
        if (!action.id) {
          action.id = authService.generateUniqueId('action');
        }
      });
      const noteChoices = await this.watchChoices(flowState, actions.map(({ id }) => id));
      const { addedIds, updatedIds } = await localDataProvider.actions.bulkUpsert(actions);
      const noted = noteChoices();

      actions.forEach(action => {
        if (updatedIds.includes(action.id)) {
          action.isUpdate = true;
        }
      })
      await this.syncToRemote(
        () => remoteDataProvider.actions.bulkUpsert(actions),
        'bulkUpsert',
        'actions',
        undefined,
        { actions }
      );
      await noted;

      return { addedIds, updatedIds };
    }
  };

  customTags = {
    list: async () => {
      return localDataProvider.customTags.list();
    },
    get: async (id: string) => {
      return localDataProvider.customTags.get(id);
    },
    create: async (payload: any) => {
      const result = await localDataProvider.customTags.create(payload);
      await this.syncToRemote(
        () => remoteDataProvider.customTags.create(result),
        'create',
        'customTag',
        result.id,
        result
      );

      return result;
    },
    update: async (id: string, payload: any) => {
      const result = await localDataProvider.customTags.update(id, payload);
      const newTag = await localDataProvider.customTags.get(id);
      const body = {
        id: newTag?.id,
        name: newTag?.name,
        color: newTag?.color,
        version: newTag?.version || 1,
        updatedAt: newTag?.updatedAt?.toISOString() || new Date().toISOString(),
      };
      await this.syncToRemote(
        () => remoteDataProvider.customTags.update(id, body),
        'update',
        'customTag',
        id,
        { id, payload: body }
      );
      return result;
    },
    delete: async (id: string) => {
      await localDataProvider.customTags.delete(id);
      await this.syncToRemote(
        () => remoteDataProvider.customTags.delete(id),
        'delete',
        'customTag',
        id,
        { id }
      );
    },
    getByName: async (name: string) => {
      return localDataProvider.customTags.getByName(name);
    },
    bulkUpsert: async (tags: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.customTags.bulkUpsert(tags);

      tags.forEach(tag => {
        if (updatedIds.includes(tag.id)) {
          tag.isUpdate = true;
        }
      })
      await this.syncToRemote(
        () => remoteDataProvider.customTags.bulkUpsert(tags),
        'bulkUpsert',
        'customTags',
        undefined,
        { tags }
      );

      return { addedIds, updatedIds };
    }
  };

  // AI Analysis Reports
  aiAnalysisReports = {
    list: async (limit?: number) => {
      return localDataProvider.aiAnalysisReports.list(limit);
    },
    get: async (id: string) => {
      return localDataProvider.aiAnalysisReports.get(id);
    },
    create: async (payload: any) => {
      const result = await localDataProvider.aiAnalysisReports.create(payload);
      await this.syncToRemote(
        () => remoteDataProvider.aiAnalysisReports.create(result),
        'create',
        'aiAnalysisReport',
        result.id,
        result
      );

      return result;
    },
    update: async (id: string, payload: any) => {
      await localDataProvider.aiAnalysisReports.update(id, payload);
      const report = await localDataProvider.aiAnalysisReports.get(id);
      const body = {
        title: report?.title,
        description: report?.description,
        status: report?.status,
        error: report?.error,
        results: report?.results,
        contactDetails: report?.contactDetails,
        version: report?.version || 1,
      };
      await this.syncToRemote(
        () => remoteDataProvider.aiAnalysisReports.update(id, body),
        'update',
        'aiAnalysisReport',
        id,
        { id, payload: body }
      );
    },
    delete: async (id: string) => {
      const result = await localDataProvider.aiAnalysisReports.delete(id);
      await this.syncToRemote(
        () => remoteDataProvider.aiAnalysisReports.delete(id),
        'delete',
        'aiAnalysisReport',
        id,
        { id }
      );
      return result;
    },
    bulkUpsert: async (reports: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.aiAnalysisReports.bulkUpsert(reports);

      reports.forEach(report => {
        if (updatedIds.includes(report.id)) {
          report.isUpdate = true;
        }
      })
      await this.syncToRemote(
        () => remoteDataProvider.aiAnalysisReports.bulkUpsert(reports),
        'bulkUpsert',
        'aiAnalysisReports',
        undefined,
        { reports }
      );

      return { addedIds, updatedIds };
    }
  };

  // AI Prompts
  aiPrompts = {
    list: async () => {
      return localDataProvider.aiPrompts.list();
    },
    get: async (id: string) => {
      return localDataProvider.aiPrompts.get(id);
    },
    create: async (payload: any) => {
      const result = await localDataProvider.aiPrompts.create(payload);
      await this.syncToRemote(
        () => remoteDataProvider.aiPrompts.create(result),
        'create',
        'aiPrompt',
        result.id,
        result
      );

      return result;
    },
    update: async (id: string, payload: any) => {
      await localDataProvider.aiPrompts.update(id, payload);
      const prompt = await localDataProvider.aiPrompts.get(id);
      const body = {
        name: prompt?.name,
        content: prompt?.content,
        type: prompt?.type,
        description: prompt?.description,
        isActive: prompt?.isActive,
        version: prompt?.version || 1,
        updatedAt: prompt?.updatedAt?.toISOString() || new Date().toISOString(),
      };
      await this.syncToRemote(
        () => remoteDataProvider.aiPrompts.update(id, body),
        'update',
        'aiPrompt',
        id,
        { id, payload: body }
      );
    },
    delete: async (id: string) => {
      const result = await localDataProvider.aiPrompts.delete(id);
      await this.syncToRemote(
        () => remoteDataProvider.aiPrompts.delete(id),
        'delete',
        'aiPrompt',
        id,
        { id }
      );
      return result;
    },
    bulkUpsert: async (prompts: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.aiPrompts.bulkUpsert(prompts);

      prompts.forEach(prompt => {
        if (updatedIds.includes(prompt.id)) {
          prompt.isUpdate = true;
        }
      })
      await this.syncToRemote(
        () => remoteDataProvider.aiPrompts.bulkUpsert(prompts),
        'bulkUpsert',
        'aiPrompts',
        undefined,
        { prompts }
      );

      return { addedIds, updatedIds };
    }
  };

  // Chat Messages
  chatMessages = {
    /**
     * Pull chat messages from cloud - will respect cloud sync toggle
     */
    pullFromCloud: async (since?: string) => {
      if (!authService.isAuthenticated()) {
        debugLogger.log('Skipping chat message pull - user not authenticated');
        return null;
      }
      // Check if cloud sync is enabled
      const cloudSyncEnabled = await isCloudSyncEnabled();
      if (!cloudSyncEnabled) {
        debugLogger.log('Skipping chat message pull - cloud sync is disabled');
        return null;
      }

      try {
        return await remoteDataProvider.chatMessages.pullFromCloud(since);
      } catch (error) {
        debugLogger.error('Failed to pull chat messages:', error);
        throw error;
      }
    }
  };

  // Media
  media = {
    list: async (filter?: any) => {
      return localDataProvider.media.list(filter);
    },

    get: async (id: string) => {
      return localDataProvider.media.get(id);
    },

    create: async (payload: any) => {
      // Added again before its deletion was sent: the cloud and the other devices still have the entry.
      const former = await syncQueue.takeBackMediaDeletion(payload);
      if (former) {
        const { entry, unsent } = former;
        return this.media.update(entry.id, {
          // What another device changed meanwhile stays.
          ...Object.fromEntries(unsent.map(field => [field, entry[field]])),
          url: payload.url,
          updatedAt: new Date(),
          chatId: payload.chatId ?? entry.chatId,
          messageId: payload.messageId ?? entry.messageId
        });
      }
      const result = await localDataProvider.media.create(payload);

      // 异步同步到远程
      await this.syncToRemote(
        () => remoteDataProvider.media.create(result),
        'create',
        'media',
        result.id,
        result
      );

      return result;
    },

    update: async (id: string, payload: any) => {
      const result = await localDataProvider.media.update(id, payload);

      if (!result) return result;

      // 异步同步到远程
      // Only what changed: another device may have changed the rest.
      const body = {
        name: payload?.name === undefined ? undefined : result.name,
        tags: payload?.tags === undefined ? undefined : result.tags,
        description: payload?.description === undefined ? undefined : result.description,
        thumbnailUrl: payload?.thumbnailUrl === undefined ? undefined : result.thumbnailUrl,
        ...(payload?.url ? { url: result.url } : {}),
        usedCount: result?.usedCount,
        version: result?.version
      };
      await this.syncToRemote(
        () => remoteDataProvider.media.update(id, body),
        'update',
        'media',
        id,
        { id, payload: body }
      );

      return result;
    },

    delete: async (id: string) => {
      const entry = await localDataProvider.media.get(id);
      const deletedAt = Date.now();
      await localDataProvider.media.delete(id);

      // 异步同步到远程
      await this.syncToRemote(
        () => remoteDataProvider.media.delete(id, deletedAt),
        'delete',
        'media',
        id,
        { id, deletedAt, entry }
      );
    },

    incrementUsageCount: async (id: string) => {
      await localDataProvider.media.incrementUsageCount(id);
      const mediaFile = await localDataProvider.media.get(id);

      if (mediaFile) {
        await this.syncToRemote(
          () => remoteDataProvider.media.update(id, {
            usedCount: mediaFile.usedCount,
            version: mediaFile.version
          }),
          'incrementUsageCount',
          'media',
          id,
          { id, usedCount: mediaFile.usedCount, version: mediaFile.version }
        );
      }
    },

    bulkUpsert: async (media: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.media.bulkUpsert(media);

      media.forEach(item => {
        if (updatedIds.includes(item.id)) {
          item.isUpdate = true;
        }
      })
      await this.syncToRemote(
        () => remoteDataProvider.media.bulkUpsert(media),
        'bulkUpsert',
        'media',
        undefined,
        { media }
      );

      return { addedIds, updatedIds };
    },

    getStats: async () => {
      return localDataProvider.media.getStats();
    },

    getByChatId: async (chatId: string) => {
      return localDataProvider.media.getByChatId(chatId);
    },

    search: async (query: string) => {
      return localDataProvider.media.search(query);
    }
  };

  // Media Tags
  mediaTags = {
    list: async () => {
      return localDataProvider.mediaTags.list();
    },

    get: async (id: string) => {
      return localDataProvider.mediaTags.get(id);
    },

    getByName: async (name: string) => {
      return localDataProvider.mediaTags.getByName(name);
    },

    create: async (payload: any) => {
      const result = await localDataProvider.mediaTags.create(payload);

      // 异步同步到远程
      await this.syncToRemote(
        () => remoteDataProvider.mediaTags.create(result),
        'create',
        'mediaTag',
        result.id,
        result
      );

      return result;
    },

    update: async (id: string, payload: any) => {
      const result = await localDataProvider.mediaTags.update(id, payload);

      if (!result) return result;

      const updatedTag = await localDataProvider.mediaTags.get(id);

      // 异步同步到远程
      const body = {
        name: updatedTag?.name,
        color: updatedTag?.color,
        usageCount: updatedTag?.usageCount,
        version: updatedTag?.version
      };
      await this.syncToRemote(
        () => remoteDataProvider.mediaTags.update(id, body),
        'update',
        'mediaTag',
        id,
        { id, payload: body }
      );

      return result;
    },

    upsert: async (id: string, payload: any) => {
      const existingTag = await localDataProvider.mediaTags.get(id);
      let result;

      if (existingTag) {
        result = await localDataProvider.mediaTags.update(id, payload);
      } else {
        result = await localDataProvider.mediaTags.create({ id, ...payload });
      }

      if (!result) return result;

      // 异步同步到远程
      await this.syncToRemote(
        () => existingTag ? remoteDataProvider.mediaTags.upsert(id, result) : remoteDataProvider.mediaTags.create(result),
        existingTag ? 'update' : 'create',
        'mediaTag',
        id,
        existingTag ? { id, payload: result } : result
      );

      return result;
    },

    delete: async (id: string) => {
      await localDataProvider.mediaTags.delete(id);

      // 异步同步到远程
      await this.syncToRemote(
        () => remoteDataProvider.mediaTags.delete(id),
        'delete',
        'mediaTag',
        id,
        { id }
      );
    },

    incrementUsage: async (id: string) => {
      await localDataProvider.mediaTags.incrementUsage(id);
      const tag = await localDataProvider.mediaTags.get(id);

      if (tag) {
        await this.syncToRemote(
          () => remoteDataProvider.mediaTags.update(id, {
            usageCount: tag.usageCount,
            version: tag.version
          }),
          'incrementUsage',
          'mediaTag',
          id,
          { id, usageCount: tag.usageCount, version: tag.version }
        );
      }
    },

    bulkUpsert: async (tags: any[]) => {
      const { addedIds, updatedIds } = await localDataProvider.mediaTags.bulkUpsert(tags);

      tags.forEach(tag => {
        if (updatedIds.includes(tag.id)) {
          tag.isUpdate = true;
        }
      })
      await this.syncToRemote(
        () => remoteDataProvider.mediaTags.bulkUpsert(tags),
        'bulkUpsert',
        'mediaTags',
        undefined,
        { tags }
      );

      return { addedIds, updatedIds };
    },

    getPopular: async (limit?: number) => {
      return localDataProvider.mediaTags.getPopular(limit);
    }
  };

  callLogs = {
    list: async (filter?: any) => {
      return localDataProvider.callLogs.list(filter);
    },

    get: async (id: string) => {
      return localDataProvider.callLogs.get(id);
    },

    bulkUpsert: async (logs: any[]) => {
      const result = await localDataProvider.callLogs.bulkUpsert(logs);
      debugLogger.log('call log bulkUpsert', result);
      if (result.needSyncLogs.length > 0) {
        await this.syncToRemote(
          () => remoteDataProvider.callLogs.bulkUpsert(result.needSyncLogs),
          'bulkUpsert',
          'callLogs',
          undefined,
          { logs: result.needSyncLogs }
        );
      }
      return result;
    },

    delete: async (id: string) => {
      await localDataProvider.callLogs.delete(id);
      await this.syncToRemote(
        () => remoteDataProvider.callLogs.delete(id),
        'delete',
        'callLogs',
        id,
        { id }
      );
    }
  };

  plugins = {
    list: async () => {
      return localDataProvider.plugins.list();
    },

    get: async (id: string) => {
      return localDataProvider.plugins.get(id);
    },

    create: async (payload: any) => {
      const result = await localDataProvider.plugins.create(payload);
      await this.syncToRemote(
        () => remoteDataProvider.plugins.create(result),
        'create',
        'plugin',
        result.id,
        result
      );
      return result;
    },

    update: async (id: string, payload: any) => {
      const noteChoices = await this.watchChoices(pluginState, [id]);
      const result = await localDataProvider.plugins.update(id, payload);
      const noted = noteChoices();
      if (result) {
        await this.syncToRemote(
          () => remoteDataProvider.plugins.update(id, payload),
          'update',
          'plugin',
          id,
          { id, payload }
        );
      }
      await noted;
      return result;
    },

    delete: async (id: string) => {
      const noteChoices = await this.watchChoices(pluginState, [id]);
      await localDataProvider.plugins.delete(id);
      const noted = noteChoices();
      await this.syncToRemote(
        () => remoteDataProvider.plugins.delete(id),
        'delete',
        'plugin',
        id,
        { id }
      );
      await noted;
    },

    toggle: async (id: string, enabled: boolean) => {
      const noteChoices = await this.watchChoices(pluginState, [id]);
      const result = await localDataProvider.plugins.toggle(id, enabled);
      const noted = noteChoices();
      await this.syncToRemote(
        () => remoteDataProvider.plugins.toggle(id, enabled),
        'toggle',
        'plugin',
        id,
        { id, enabled }
      );
      await noted;
      return result;
    },

    bulkUpsert: async (plugins: any[]) => {
      const noteChoices = await this.watchChoices(pluginState, plugins.map(({ id }) => id));
      const { addedIds, updatedIds } = await localDataProvider.plugins.bulkUpsert(plugins);
      const noted = noteChoices();
      await this.syncToRemote(
        () => remoteDataProvider.plugins.bulkUpsert(plugins),
        'bulkUpsert',
        'plugins',
        undefined,
        { plugins }
      );
      await noted;
      return { addedIds, updatedIds };
    },
  };

  /**
   * 获取同步状态
   */
  getSyncStatus() {
    return {
      isOnline: this.isOnline,
      syncEnabled: this.syncEnabled,
      queueSize: syncQueue.getQueueSize(),
      lastSyncAttempt: syncQueue.getLastSyncAttempt()
    };
  }
}

// 导出单例实例
export const hybridDataProvider = new HybridDataProvider();
