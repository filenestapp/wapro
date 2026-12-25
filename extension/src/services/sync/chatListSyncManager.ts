import { startTimer } from '../access';
import { ChatMessage, DbContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { db, dbUtils, getCurrentDatabase } from '../../utils/database';
import type { DbChatUpload, WAProDatabase } from '../../utils/database/schema';
import { apiClient, APIError } from '../apiClient';
import { authService } from '../authService';
import { isCloudSyncRefusal } from '../billingService';
import { hasStorageRoom, remindStorageFull, rereadStorage, storageRoom, takeRefusedSize } from '../storageQuota';
import { MAX_FILE_BYTES } from '../../config/uploadLimits';
import { currentAccount } from '../currentAccount';
import { hybridDataProvider } from '../dataProvider';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { whatsappService } from '../whatsapp';
import { mediaSession } from '../mediaService';
import { refreshBlockedContacts } from './blockedContacts';
import { contactSyncManager } from './contactSyncManager';
import { settingService } from '../settingService';
import { groupsOfMessage, isGroupId } from '../../utils/groupIds';
import { isChoiceUnsure, isGroupOff, isSince, uploadsFrom } from '../../utils/groupSync';
import type { ModuleSyncResult } from '../appStartupManager';

const LAST_CHAT_LIST_SYNC_KEY = 'chatListLastSync';
const CHAT_MESSAGE_SYNC_BATCH_SIZE = 200;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024; // The server takes 8 MB over WebSocket and 20 MB over HTTP.
const MAX_PARALLEL_UPLOADS = 4; // chats
const MAX_PARALLEL_CHATS = 3; // of a run over all chats, so that a place is left for the user
const MAX_CHAT_READS = 4;
const MAX_MEDIA_UPLOADS = 3;
const HOUR_MS = 60 * 60_000;
const MAX_WAIT_HOURS = 6;
const MAX_MEDIA_WAIT_HOURS = 7 * 24; // a file that WhatsApp no longer has never comes back
const MAX_REFUSED_NOTED = 1000;
const RETRY_MS = 30_000;
const BLOCKED_RETRY_MS = 5 * 60_000; // while it is not known whom the user has blocked
const MAX_RETRY_MS = 5 * 60_000;

export interface UploadResult {
  success: boolean;
  messageCount: number;
  /** Messages that the server can never store. They are skipped. */
  refusedCount: number;
  lastSyncedMessageId: string;
  lastSyncedMessageTimestamp: number;
  /** Uploading is not allowed (any more), so the other chats need not be tried. */
  stopped?: boolean;
}

interface UploadOptions {
  mode: 'full' | 'incremental';
  batchSize?: number;
  parseQuoteMsg?: boolean;
  onProgress?: (progress: { phase: string; batchCount: number; syncedMessages: number }) => void;
  signal?: AbortSignal;
  /** Only what is new. The unfinished history is left to the runs over all chats. */
  newOnly?: boolean;
  /** Also what failed several times and would wait otherwise. */
  force?: boolean;
}

/** What the Contacts page shows about the uploads of one chat. */
export interface UploadInfo {
  hasUploads: boolean;
  refusedCount: number;
}

interface MissedChat {
  sameAccount: () => boolean;
  /** The time of a message that could not be noted in the upload state yet. */
  unnoted?: number;
}

/** WhatsApp cannot read this chat. The connection and the server are not the problem. */
class ChatFailure extends Error {}

const withFailure = <T extends { failures?: number; retryAt?: number }>(state: T, maxWaitHours = MAX_WAIT_HOURS): T => {
  const failures = (state.failures ?? 0) + 1;
  const wait = failures < 3 ? 0 : Math.min(2 ** (failures - 3), maxWaitHours) * HOUR_MS;
  return { ...state, failures, retryAt: Date.now() + wait };
};

const isDue = (state: { retryAt?: number }): boolean => (state.retryAt ?? 0) <= Date.now();

/** The server will give the same answer again. */
const isFinalRefusal = (result: unknown): boolean => typeof result === 'string' && /^invalid payload\b/.test(result);

/**
 * The body of a media message is the link to its uploaded file. Without the file it is WhatsApp's
 * thumbnail or the caption, which can be a link itself.
 */
const mediaLink = (message: ChatMessage | null | undefined): string | undefined =>
  (message?.isMedia && message.body !== message.caption && /^https?:\/\//.test(message.body ?? '') ? message.body : undefined);

/** Splits the messages, in their order, so that each part fits into one request. A part has at least one. */
const splitBySize = (messages: ChatMessage[]): ChatMessage[][] => {
  const encoder = new TextEncoder();
  const parts: ChatMessage[][] = [];
  let size = Infinity;
  for (const message of messages) {
    const bytes = encoder.encode(JSON.stringify(message)).length + 1;
    if (size + bytes > MAX_REQUEST_BYTES - 1024) { // some room for what is around the messages
      parts.push([]);
      size = 0;
    }
    parts[parts.length - 1].push(message);
    size += bytes;
  }
  return parts;
};

/** Waits for the promise, but no longer than until the signal aborts. */
const untilAborted = async (promise: Promise<unknown>, signal?: AbortSignal): Promise<void> => {
  if (!signal) {
    await promise;
    return;
  }
  let stop = () => {};
  const aborted = new Promise<void>(resolve => { stop = resolve; });
  signal.addEventListener('abort', stop);
  try {
    if (!signal.aborted) await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
};

class ChatListSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private uploads = new Map<string, { result: Promise<UploadResult>; newOnly: boolean; sameAccount: () => boolean }>();
  private runningUploads = 0;
  private waitingUploads: Array<() => void> = [];
  private chatReads = 0;
  private waitingReads: Array<() => void> = [];
  private uploadingMedia = false;
  /** Chats with a message whose live upload failed. */
  private missedChats = new Map<string, MissedChat>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = RETRY_MS;
  private laterRun: ReturnType<typeof setTimeout> | null = null;
  private isRetrying = false;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => { if (this.retryTimer !== null) this.retrySoon(0); });
    }
  }

  private get module(): SyncModule {
    return getModuleByKey('chatList') || {
      key: 'chatList',
      name: 'Chat Messages',
      storageKey: LAST_CHAT_LIST_SYNC_KEY,
      syncInterval: 60 * 60_000,
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  private get syncInterval(): number {
    return this.module.syncInterval || 60 * 60_000;
  }

  startInterval() {
    if (this.intervalId !== null) return;
    this.intervalId = startTimer('cloud', () => void this.syncAll(), this.syncInterval);
    debugLogger.log(`ChatListSyncManager: started interval sync every ${this.syncInterval}ms`);
  }

  stopInterval() {
    if (this.laterRun !== null) clearTimeout(this.laterRun);
    this.laterRun = null;
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
      debugLogger.log('ChatListSyncManager: stopped interval sync');
    }
  }

  /**
   * 执行完整的聊天列表同步 - 与其他同步管理器保持一致的接口
   */
  async syncAll(): Promise<ModuleSyncResult> {
    if (!authService.isAuthenticated()) {
      debugLogger.log('User is not authenticated, skipping chat list sync');
      return { status: 'skipped' };
    }
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping chat list sync');
      return { status: 'skipped' };
    }
    // 使用增量同步替代批量同步
    return this.performIncrementalSync();
  }

  /**
   * Full sync: uploads the whole history of every chat again, whatever the cursors say.
   */
  async performSync(): Promise<ModuleSyncResult> {
    return this.runForContacts('Full', () => true, contact => this.syncContactMessagesPaginated(contact, { mode: 'full' }));
  }

  // Chat messages leave the device only while the user is signed in and Cloud Sync is on.
  private async canUploadMessages(): Promise<boolean> {
    return authService.isAuthenticated() && await isCloudSyncEnabled();
  }

  /** A check that the account and the WhatsApp number, which has its own database, stay the same. */
  private watchAccount(): () => boolean {
    const session = authService.getSessionGeneration();
    const database = getCurrentDatabase();
    return () => session === authService.getSessionGeneration() && database === getCurrentDatabase();
  }

  /**
   * Uploads one batch and returns the IDs of the messages that the server can never store, or null
   * if uploading is not allowed (any more). Throws unless the server gave a final answer for every
   * message, so that a caller never moves its cursor past a lost message.
   */
  private async syncChatMessages(messages: ChatMessage[], sameAccount: () => boolean, signal?: AbortSignal): Promise<string[] | null> {
    // A message without an ID can never be stored.
    const uploadable = messages.filter(message => message?.id);
    if (uploadable.length < messages.length) {
      debugLogger.warn(`Skipping ${messages.length - uploadable.length} messages without an ID`);
    }
    if (uploadable.length === 0) return [];
    const results: Record<string, string> = {};
    for (const part of splitBySize(uploadable)) {
      const partResults = await this.sendChatMessages(part, sameAccount, signal);
      if (!partResults) return null;
      Object.assign(results, partResults);
    }
    const missing = uploadable.filter(({ id }) => results[id] !== 'ok' && results[id] !== 'deleted');
    const refused = missing.filter(({ id }) => isFinalRefusal(results[id]));
    if (refused.length < missing.length) {
      throw new Error(`The server did not store ${missing.length - refused.length} of ${uploadable.length} messages`);
    }
    if (refused.length > 0) {
      debugLogger.warn(`The server can never store ${refused.length} of ${uploadable.length} messages`);
    }
    return refused.map(({ id }) => id);
  }

  /** Sends one request. Returns the result for each message, or null if uploading is not allowed. */
  private async sendChatMessages(messages: ChatMessage[], sameAccount: () => boolean, signal?: AbortSignal): Promise<Record<string, string> | null> {
    if (!(await this.canUploadMessages()) || !sameAccount()) {
      debugLogger.log('Not signed in, cloud sync is off or the account changed, skipping chat message upload');
      return null;
    }
    // request() can send a batch again over HTTP. It must not do so for the next account.
    const cancel = new AbortController();
    const onSessionChange = () => { if (!sameAccount()) cancel.abort(); };
    const onCancel = () => cancel.abort();
    const timer = setTimeout(onCancel, UPLOAD_TIMEOUT_MS);
    signal?.addEventListener('abort', onCancel);
    if (signal?.aborted) onCancel();
    window.addEventListener('auth:session-changed', onSessionChange);
    try {
      const response = await apiClient.request<Record<string, string>>('/user/sync/chat-messages', {
        method: 'POST',
        body: { messages },
        timeout: UPLOAD_TIMEOUT_MS,
        signal: cancel.signal,
        suppressErrorToast: true,
      });
      // Over WebSocket, request() returns the body of an error answer instead of throwing.
      if (response?.code !== 0) {
        throw new APIError(response?.message || 'The server did not accept the messages',
          Number(response?.code) || 0, response?.code ?? 0, response, false);
      }
      if (!response.data || typeof response.data !== 'object') {
        throw new Error('The server did not report a result for the messages');
      }
      return response.data;
    } catch (error) {
      if (!sameAccount() || await isCloudSyncRefusal(error)) return null;
      if (!signal?.aborted) debugLogger.error('Failed to sync chat messages:', error);
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCancel);
      window.removeEventListener('auth:session-changed', onSessionChange);
    }
  }

  /** Puts the known links into a page. A media message without one gets it later: see uploadPendingMedia. */
  private async withMediaLinks(database: WAProDatabase, account: string, messages: ChatMessage[]): Promise<ChatMessage[]> {
    const media = messages.filter(message => message?.id && message.isMedia);
    if (media.length === 0) return messages;
    const rows = await database.chatMedia.bulkGet(media.map(({ id }) => [account, id]));
    const links = new Map(media.map((message, index) => [message, rows[index]?.link]));
    return messages.map(message => (links.has(message)
      ? { ...message, body: links.get(message) ?? mediaLink(message) ?? message.caption ?? '' }
      : message));
  }

  /** Notes the files of uploaded messages that have no link yet. */
  private async noteMissingMedia(database: WAProDatabase, account: string, chatId: string, messages: ChatMessage[]): Promise<void> {
    const ids = messages.filter(message => message?.id && message.isMedia && !mediaLink(message)).map(({ id }) => id);
    if (ids.length === 0) return;
    await database.transaction('rw', database.chatMedia, async () => {
      const rows = await database.chatMedia.bulkGet(ids.map(id => [account, id]));
      await database.chatMedia.bulkPut(ids.filter((_id, index) => !rows[index])
        .map(messageId => ({ account, messageId, chatId, retryAt: 0 })));
    });
  }

  /**
   * Fetches the noted media files, a few at a time, and uploads each message again with its link.
   * A file that cannot be fetched stays noted. The more often that happens, the longer it waits.
   * The files of blocked contacts and of groups that are not switched on, and files without room in the storage, stay
   * noted as they are.
   */
  private async uploadPendingMedia(): Promise<void> {
    // During a run over all chats the text goes first. The run starts the media at its end.
    if (this.uploadingMedia || this.syncing) return;
    this.uploadingMedia = true;
    try {
      const sameAccount = this.watchAccount();
      if (!(await this.canUploadMessages())) return;
      const { chatMedia, contacts } = getCurrentDatabase();
      const account = currentAccount();
      const start = Date.now(); // A file that fails in this run gets a later retryAt.
      const due = () => chatMedia.where('[account+retryAt]').between([account, 0], [account, start]);
      if (await due().count() === 0) return;
      if (!(await refreshBlockedContacts()) || !sameAccount()) return;
      const blocked = new Set((await contacts.toArray()).filter(contact => contact.contactInfo?.isContactBlocked).map(({ id }) => id));
      // Read again for each step: a group can be switched off at any time.
      const allowed = async () => {
        const groups = new Set<string>();
        await due().each(({ chatId, messageId }) => groupsOfMessage(chatId, messageId).forEach(group => groups.add(group)));
        const off = new Set<string>();
        for (const group of groups) if (await isGroupOff(group)) off.add(group);
        return due().filter(({ chatId, messageId }) => (!chatId || !blocked.has(chatId))
          && !groupsOfMessage(chatId, messageId).some(group => off.has(group)));
      };
      const withoutRoom = async () => {
        const room = storageRoom();
        return (await allowed()).filter(({ bytes }) => !hasStorageRoom(bytes, room)).count();
      };
      if (await withoutRoom() > 0) await rereadStorage();
      while (await this.canUploadMessages() && sameAccount()) {
        const room = storageRoom();
        const pending = await (await allowed()).filter(({ bytes }) => hasStorageRoom(bytes, room))
          .limit(MAX_MEDIA_UPLOADS).toArray();
        if (pending.length === 0) {
          if (await withoutRoom() > 0) remindStorageFull();
          return;
        }
        const messages = await Promise.all(pending.map(({ messageId }) => this.fetchMediaMessage(messageId)));
        const linked = messages.filter(message => message !== null && mediaLink(message)) as ChatMessage[];
        if (linked.length > 0 && !(await this.syncChatMessages(linked, sameAccount))) return;
        if (!sameAccount()) return;
        for (const [index, row] of pending.entries()) {
          const link = mediaLink(messages[index]);
          const bytes = takeRefusedSize(row.messageId) || messages[index]?.filesize || row.bytes;
          if (link) await chatMedia.put({ account, messageId: row.messageId, link });
          // Without retryAt it is never due again.
          else if (bytes && bytes > MAX_FILE_BYTES) await chatMedia.put({ account, messageId: row.messageId, bytes });
          else if (!hasStorageRoom(bytes)) await chatMedia.put({ ...row, bytes });
          else await chatMedia.put(withFailure({ ...row, bytes }, MAX_MEDIA_WAIT_HOURS));
        }
      }
    } catch (error) {
      debugLogger.error('Failed to upload chat media:', error); // They stay noted for the next run.
    } finally {
      this.uploadingMedia = false;
    }
  }

  /** The message with the link to its uploaded file as body, or null if that did not work. */
  private async fetchMediaMessage(messageId: string): Promise<ChatMessage | null> {
    try {
      const message: ChatMessage | null = await whatsappService.request('GET_MESSAGE_WITH_MEDIA', {
        messageId, session: mediaSession(), maxBytes: Math.min(MAX_FILE_BYTES, storageRoom()),
      });
      return message?.id === messageId ? message : null;
    } catch (error) {
      debugLogger.warn('Failed to fetch chat media:', error);
      return null;
    }
  }

  /** Reads chat history from WhatsApp, at most MAX_CHAT_READS pages at the same time. */
  private async readHistory(payload: object): Promise<ChatMessage[]> {
    if (this.chatReads >= MAX_CHAT_READS) {
      await new Promise<void>(resolve => this.waitingReads.push(resolve)); // takes over a place
    } else {
      this.chatReads++;
    }
    try {
      return (await whatsappService.request('GET_CHAT_MESSAGES_HISTORY', payload)) || [];
    } finally {
      const next = this.waitingReads.shift();
      if (next) next();
      else this.chatReads--;
    }
  }

  /**
   * 获取特定聊天的最后消息信息
   */
  async getChatLastMessageInfo(chatId: string): Promise<{ lastMessageId: string; lastMessageTimestamp: number } | null> {
    try {
      const chatLastMessage = await dbUtils.chatLastMessages.get(chatId);
      if (!chatLastMessage) return null;

      return {
        lastMessageId: chatLastMessage.lastMessageId,
        lastMessageTimestamp: chatLastMessage.lastMessageTimestamp
      };

    } catch (error) {
      debugLogger.error('Failed to get chat last message info:', error);
      return null;
    }
  }

  /**
   * 检查聊天是否需要同步
   */
  async needsSync(chatId: string, lastMessageTimestamp: number): Promise<boolean> {
    try {
      const chatLastMessage = await dbUtils.chatLastMessages.get(chatId);
      if (!chatLastMessage) return true;

      // 如果本地消息的时间戳比数据库中的时间戳新，则需要同步
      return lastMessageTimestamp > chatLastMessage.lastMessageTimestamp;

    } catch (error) {
      debugLogger.error('Failed to check if chat needs sync:', error);
      return true;
    }
  }

  /**
   * 设置最后同步时间
   */
  private async setLastSync(value: string) {
    await settingService.setSetting(this.storageKey, value);
    // await db.settings.put({
    //   key: LAST_CHAT_LIST_SYNC_KEY,
    //   value,
    //   updatedAt: new Date()
    // });
  }

  /**
   * 手动触发同步
   */
  async syncNow(): Promise<ModuleSyncResult> {
    return this.performIncrementalSync();
  }

  /**
   * Incremental sync: uploads what is new since each chat's cloud cursor, and the history of a chat
   * as far as it is not uploaded yet.
   */
  async performIncrementalSync(): Promise<ModuleSyncResult> {
    return this.runForContacts(
      'Incremental',
      (contact, state) => this.shouldSyncCloudIncrementally(contact, state),
      contact => this.syncContactMessagesPaginated(contact, { mode: 'incremental' }),
    );
  }

  /** Syncs a few chats at a time, then starts the media. A failed chat does not stop the others. */
  private async runForContacts(
    label: string,
    needsSync: (contact: DbContact, state: DbChatUpload) => boolean,
    sync: (contact: DbContact) => Promise<UploadResult>,
  ): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;

    try {
      const sameAccount = this.watchAccount();
      if (!(await this.canUploadMessages())) return { status: 'skipped' };
      const isKnown = await refreshBlockedContacts();
      if (!sameAccount()) return { status: 'skipped' };
      if (!isKnown) {
        this.laterRun ??= setTimeout(async () => {
          this.laterRun = null;
          if (!(await this.canUploadMessages()) || !sameAccount()) return;
          // The contacts were held back for the same reason.
          await contactSyncManager.syncAll();
          await this.syncAll();
        }, BLOCKED_RETRY_MS);
        return { status: 'skipped' };
      }

      const states = new Map((await db.chatUploads.where('account').equals(currentAccount()).toArray())
        .map(state => [state.chatId, state]));
      const contacts: DbContact[] = [];
      for (const contact of await this.getContactsWitChats()) {
        if (!contact.contactInfo.isContactBlocked && !(await isGroupOff(contact.id))
          && needsSync(contact, states.get(contact.id) ?? { account: currentAccount(), chatId: contact.id })) contacts.push(contact);
      }
      debugLogger.log(`${label} chat sync: ${contacts.length} chats`);

      let failedCount = 0;
      let isStopped = false;
      const remaining = contacts.values();
      const syncRemaining = async () => {
        for (const contact of remaining) {
          // Signed out or switched off meanwhile, or another account: a deliberate stop, not a failure.
          if (isStopped || !(await this.canUploadMessages()) || !sameAccount()) {
            isStopped = true;
            return;
          }
          try {
            const result = await sync(contact);
            if (result.stopped) isStopped = true;
            else if (!result.success) failedCount++;
          } catch (error) {
            failedCount++;
            debugLogger.error(`Failed to sync contact ${contact.id}:`, error);
          }
        }
      };
      await Promise.all(Array.from({ length: MAX_PARALLEL_CHATS }, syncRemaining));
      if (isStopped) return { status: 'skipped' };

      if (failedCount > 0) {
        debugLogger.warn(`${label} chat sync completed with ${failedCount} failed chats`);
        return { status: 'failed' };
      }

      if (!sameAccount()) return { status: 'skipped' };
      await this.setLastSync(new Date().toISOString());
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.error(`${label} chat sync failed:`, error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
      void this.uploadPendingMedia();
    }
  }

  /**
   * 获取所有有聊天记录的contacts
   */
  private async getContactsWitChats(): Promise<DbContact[]> {
    try {
      const contacts = await db.contacts.toArray();
      const filtered = contacts.filter(contact =>
        contact.contactInfo.hasChat === true &&
        contact.contactInfo.id
      );
      // 个人在前，群在后
      filtered.sort((a, b) => {
        const aIsGroup = a.contactInfo.id?.endsWith('@g.us') ? 1 : 0;
        const bIsGroup = b.contactInfo.id?.endsWith('@g.us') ? 1 : 0;
        return aIsGroup - bIsGroup;
      });
      return filtered;
    } catch (error) {
      debugLogger.error('Failed to get contacts with chats:', error);
      throw error;
    }
  }

  private shouldSyncCloudIncrementally(contact: DbContact, state: DbChatUpload): boolean {
    if (state.missedSince === undefined && !this.extractPreviewTimestamp(contact.contactInfo.preview)) return false;
    return (this.hasNews(contact, state) && this.isNewsDue(contact, state)) || (!!state.backfill && isDue(state.backfill));
  }

  private hasNews(contact: DbContact, state: DbChatUpload): boolean {
    return state.preview !== this.previewKey(contact) || state.missedSince !== undefined;
  }

  /** A chat that WhatsApp showed without messages does not wait once there is another new message. */
  private isNewsDue(contact: DbContact, state: DbChatUpload): boolean {
    return isDue(state) || (state.emptyPreview !== undefined && state.emptyPreview !== this.previewKey(contact));
  }

  /** Changes with every new message, also within one second. */
  private previewKey(contact: DbContact): string {
    const { preview } = contact.contactInfo;
    return `${preview?.id ?? ''}|${this.extractPreviewTimestamp(preview) ?? ''}`;
  }

  /**
   * Notes a message that has just arrived, for every account that has uploads of this chat. A late one
   * belongs before the cursor, where an incremental upload does not look. The next run goes back to
   * its time. During an upload the cursor moves, so then every message is noted.
   * It also keeps the link to a media file, so that the chat sync does not fetch it again.
   */
  async noteMessage(contactId: string, message: ChatMessage): Promise<void> {
    const { id, timestamp } = message;
    const link = mediaLink(message);
    const media = link && id && authService.isAuthenticated() ? { account: currentAccount(), messageId: id, link } : undefined;
    const { chatMedia, chatUploads } = getCurrentDatabase();
    const isUploading = this.uploads.has(contactId);
    if (timestamp) await chatUploads.where('chatId').equals(contactId).modify(state => {
      if (!isUploading && (state.cursorTime === undefined || timestamp > state.cursorTime)) return;
      state.missedSince = Math.min(state.missedSince ?? timestamp, timestamp);
      state.missedCount = (state.missedCount ?? 0) + 1;
    });
    if (media) await chatMedia.put(media);
  }

  /**
   * Uploads a message that has just arrived. Returns whether the server has it. After a failure the
   * chat is noted, whatever its preview says, and uploaded soon. The messages of a group that is not switched on stay here.
   */
  async uploadMessage(contactId: string, message: ChatMessage): Promise<boolean> {
    const database = getCurrentDatabase();
    const account = currentAccount();
    const sameAccount = this.watchAccount();
    await this.noteMessage(contactId, message)
      .catch(error => debugLogger.error('Failed to note a late message:', error));
    if (!(await this.canUploadMessages())) return false;
    const from = await uploadsFrom(contactId);
    const isUnsure = from === null && await isChoiceUnsure(contactId);
    if (!isUnsure && !isSince(from, message.timestamp)) return false;
    try {
      if (isUnsure) throw new Error('It is not known whether the group is still switched on');
      const refused = await this.syncChatMessages([message], sameAccount);
      const isStored = !!message.id && refused?.length === 0;
      if (isStored && sameAccount()) {
        await this.noteMissingMedia(database, account, contactId, [message])
          .catch(error => debugLogger.error('Failed to note a missing file:', error));
      }
      return isStored;
    } catch {
      const time = message.timestamp || Math.floor(Date.now() / 1000);
      const isNoted = await this.noteMissed(database, account, contactId, time).then(() => true, error => {
        debugLogger.error('Failed to note a missed message:', error);
        return false;
      });
      this.addMissedChat(contactId, { sameAccount, unnoted: isNoted ? undefined : time });
      if (this.retryTimer === null && !this.isRetrying) this.retrySoon();
      return false;
    }
  }

  private async noteMissed(database: WAProDatabase, account: string, contactId: string, time: number): Promise<void> {
    await this.changeUploadState(database, account, contactId, state => ({
      ...state, missedSince: Math.min(state.missedSince ?? time, time), missedCount: (state.missedCount ?? 0) + 1,
    }));
  }

  private addMissedChat(contactId: string, missed: MissedChat) {
    const known = this.missedChats.get(contactId);
    const times = [known?.sameAccount() ? known.unnoted : undefined, missed.unnoted].filter(time => time !== undefined);
    this.missedChats.set(contactId, { ...missed, unnoted: times.length > 0 ? Math.min(...times) : undefined });
  }

  private retrySoon(delay = this.retryDelay) {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.retryMissedChats(), delay);
  }

  /** Goes on, less and less often, until every chat is uploaded or uploading is not allowed any more. */
  private async retryMissedChats(): Promise<void> {
    this.retryTimer = null;
    this.isRetrying = true;
    let hasFailed = false;
    for (const [contactId, missed] of [...this.missedChats]) {
      this.missedChats.delete(contactId); // a message that fails from now on notes it again
      const isDone = await this.uploadMissedChat(contactId, missed).catch(() => false);
      if (isDone) continue;
      hasFailed = true;
      if (missed.sameAccount()) this.addMissedChat(contactId, missed);
    }
    this.isRetrying = false;
    this.retryDelay = hasFailed ? Math.min(this.retryDelay * 2, MAX_RETRY_MS) : RETRY_MS;
    if (this.missedChats.size > 0) this.retrySoon();
  }

  /** Returns false if the chat has to be tried again soon. Whatever else is missing is left to the runs over all chats. */
  private async uploadMissedChat(contactId: string, missed: MissedChat): Promise<boolean> {
    const { sameAccount } = missed;
    if (!(await this.canUploadMessages()) || !sameAccount()) return true;
    const database = getCurrentDatabase();
    const contact = await database.contacts.get(contactId);
    if (!contact?.contactInfo?.id) return true;
    if (missed.unnoted !== undefined) {
      await this.noteMissed(database, currentAccount(), contactId, missed.unnoted);
      missed.unnoted = undefined;
    }
    if (contact.contactInfo.isContactBlocked) return true;
    if (await isGroupOff(contactId)) return !(await isChoiceUnsure(contactId)); // unsure: it is tried again
    // A chat without any upload is left to the runs over all chats, like in syncContactMessages().
    if (!(await this.readUploadState(database, currentAccount(), contactId)).cursorId) return true;
    if (!sameAccount()) return true;
    if (this.uploads.has(contactId)) return false; // the other chats do not wait for it
    const result = await this.syncContactMessagesPaginated(contact, { mode: 'incremental', newOnly: true });
    if (result.stopped || !sameAccount()) return true;
    if (!result.success) return false;
    // Another message may have been missed meanwhile.
    const state = await this.readUploadState(database, currentAccount(), contactId);
    return state.missedSince === undefined || !isDue(state);
  }

  /** The last message of a group went to the cloud without its text while it was not known whether the group is still on. */
  private async sendLastText(groupId: string): Promise<void> {
    const saved = await getCurrentDatabase().contacts.get(groupId);
    const { lastMessage, lastMessageTimestamp } = saved?.customData ?? {};
    if (!lastMessage) return;
    await hybridDataProvider.contacts.update(groupId, { lastMessage, lastMessageTimestamp }, saved!.contactInfo)
      .catch(error => debugLogger.warn('The last message of a group was not sent with it:', error));
  }

  /** What is known about the uploads of one chat for the current account. */
  async getUploadInfo(contactId: string): Promise<UploadInfo> {
    const state = await this.readUploadState(getCurrentDatabase(), currentAccount(), contactId);
    return { hasUploads: !!state.cursorId, refusedCount: state.refused?.length ?? 0 };
  }

  /**
   * Syncs one contact's messages.
   * cloud=true uploads what is new since the cloud cursor. A chat that was never uploaded is left
   * to the runs over all chats: this is called for all contacts at the same time.
   * cloud=false uploads nothing: it returns what is new since the local cursor, for the statistics
   * on this device. The two cursors are independent.
   */
  public async syncContactMessages(contact: DbContact, count:number=-1, parseQuoteMsg:boolean=true, download:boolean=true, cloud:boolean=false): Promise<{ success: boolean; isFirstSync: boolean; hasNewMessages: boolean; messageCount: number; messages: ChatMessage[], lastSyncedMessageId :string, lastSyncedMessageTimestamp: number; stopped?: boolean }> {
    const { contactInfo, customData } = contact;
    const cursorId = customData.lastSyncedMessageId;
    const state = cloud ? await this.readUploadState(getCurrentDatabase(), currentAccount(), contact.id) : undefined;
    const cursorTimestamp = state
      ? (state.cursorId && state.cursorTime) || 0
      : (cursorId && customData.lastSyncedMessageTimestamp) || 0;
    const isFirstSync = !cursorTimestamp;
    const batchSize = count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const unchanged = { success: true, isFirstSync, hasNewMessages: false, messageCount: 0, messages: [] as ChatMessage[], lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };

    if (contactInfo.isContactBlocked) return unchanged;
    if (state) {
      if (await isGroupOff(contact.id)) return unchanged;
      const upload = this.uploads.get(contact.id);
      const running = upload?.sameAccount() ? upload.result : undefined;
      if (!running && (isFirstSync || !this.isNewsDue(contact, state) || !this.hasNews(contact, state))) return unchanged;
      const result = await (running
        ?? this.syncContactMessagesPaginated(contact, { mode: 'incremental', batchSize, parseQuoteMsg, newOnly: true }));
      return { ...unchanged, ...result, hasNewMessages: !isFirstSync && result.messageCount > 0 };
    }
    if (!isFirstSync && (this.extractPreviewTimestamp(contactInfo.preview) || 0) <= cursorTimestamp) return unchanged;

    try {
      // The statistics start with the messages after the first run, which only needs the newest one.
      const messages = isFirstSync
        ? await this.getFirstTimeSyncMessages(contactInfo.id, 1, false, false, true)
        : await this.getIncrementalSyncMessages(contactInfo.id, cursorId!, batchSize, parseQuoteMsg, download, true);
      const latest = messages[messages.length - 1];
      if (!latest) return unchanged;

      // A full page may have cut a second in two. One second less brings the chat back.
      const timestamp = !isFirstSync && messages.length >= batchSize ? latest.timestamp - 1 : latest.timestamp;
      await this.updateContactSyncInfo(contact, latest.id, timestamp);
      return {
        ...unchanged,
        hasNewMessages: !isFirstSync,
        messageCount: isFirstSync ? 0 : messages.length,
        messages: isFirstSync ? [] : messages,
        lastSyncedMessageId: latest.id,
        lastSyncedMessageTimestamp: timestamp,
      };
    } catch (error) {
      debugLogger.error(`Failed to sync messages for contact ${contactInfo.id}:`, error);
      return { ...unchanged, success: false };
    }
  }

  /**
   * 首次同步：获取最近200条消息
   * @public - 可被其他模块调用
   */
  public async getFirstTimeSyncMessages(chatId: string, count:number =CHAT_MESSAGE_SYNC_BATCH_SIZE, parserQuoMsg:boolean=true, download:boolean=true, throwOnError:boolean=false): Promise<ChatMessage[]> {
    try {
      debugLogger.log(`Getting first-time sync messages for ${chatId} (limit: ${count})`);

      const response = await this.readHistory({
        chatId: chatId,
        options: {
          count: count
        },
        parseQuoteMsg: parserQuoMsg,
        download: download
      });

      return response;
    } catch (error) {
      debugLogger.error(`Failed to get first-time sync messages for ${chatId}:`, error);
      if (throwOnError) throw error;
      return [];
    }
  }

  public async getBeforeSyncMessages(chatId: string, afterMessageId: string, count: number = CHAT_MESSAGE_SYNC_BATCH_SIZE, parserQuoMsg:boolean=true, download:boolean=true, throwOnError:boolean=false): Promise<ChatMessage[]> {
    try {
      debugLogger.log(`Getting previous sync messages for ${chatId} before ${afterMessageId}`);

      const response = await this.readHistory({
        chatId: chatId,
        options: {
          direction: 'before',
          id: afterMessageId,
          count: count
        },
        parseQuoteMsg: parserQuoMsg,
        download: download
      });

      return response;
    } catch (error) {
      debugLogger.error(`Failed to get incremental sync messages for ${chatId}:`, error);
      if (throwOnError) throw error;
      return [];
    }
  }

  /**
   * 增量同步：获取指定消息ID之后的所有消息
   * @public - 可被其他模块调用
   */
  public async getIncrementalSyncMessages(chatId: string, afterMessageId: string, count: number = CHAT_MESSAGE_SYNC_BATCH_SIZE, parserQuoMsg:boolean=true, download:boolean=true, throwOnError:boolean=false): Promise<ChatMessage[]> {
    try {
      debugLogger.log(`Getting incremental sync messages for ${chatId} after ${afterMessageId}`);

      const response = await this.readHistory({
        chatId: chatId,
        options: {
          direction: 'after',
          id: afterMessageId,
          count: count
        },
        parseQuoteMsg: parserQuoMsg,
        download: download
      });

      return response;
    } catch (error) {
      debugLogger.error(`Failed to get incremental sync messages for ${chatId}:`, error);
      if (throwOnError) throw error;
      return [];
    }
  }

  /**
   * 从preview中提取时间戳
   */
  private extractPreviewTimestamp(preview: any): number | null {
    if (!preview) return null;

    // preview可能有不同的结构，尝试提取时间戳
    if (preview.t) {
      return preview.t; // 时间戳
    }

    if (preview.timestamp) {
      return preview.timestamp;
    }

    if (preview.message && preview.message.timestamp) {
      return preview.message.timestamp;
    }

    return null;
  }

  /**
   * 更新contact的同步信息
   */
  private async updateContactSyncInfo(
    contact: DbContact,
    lastMessageId: string,
    lastMessageTimestamp: number
  ): Promise<void> {
    try {
      await hybridDataProvider.contacts.update(contact.id, {
        lastSyncedMessageId: lastMessageId,
        lastSyncedMessageTimestamp: lastMessageTimestamp
      });

    } catch (error) {
      debugLogger.error(`Failed to update sync info for contact ${contact.id}:`, error);
    }
  }

  private async readUploadState(database: WAProDatabase, account: string, chatId: string): Promise<DbChatUpload> {
    return await database.chatUploads.get([account, chatId]) ?? { account, chatId };
  }

  /** Changes the upload state in one step with reading it. */
  private async changeUploadState(database: WAProDatabase, account: string, chatId: string, change: (state: DbChatUpload) => DbChatUpload): Promise<void> {
    await database.transaction('rw', database.chatUploads, async () => {
      await database.chatUploads.put(change(await this.readUploadState(database, account, chatId)));
    });
  }

  /**
   * 清理同步数据
   */
  async clearSyncData(): Promise<void> {
    try {
      await db.settings.delete(this.storageKey);
      await dbUtils.chatLastMessages.clear();
      await db.chatUploads.clear();
      await db.chatMedia.clear();
      debugLogger.log('Chat list sync data cleared');
    } catch (error) {
      debugLogger.error('Failed to clear chat list sync data:', error);
    }
  }

  /**
   * 清理过期的excludeMessageIds（保留最近30天）
   */
  async cleanupExcludeMessageIds(): Promise<void> {
    try {
      await dbUtils.excludeMessageIds.cleanup(30);
      debugLogger.log('Cleaned up old exclude message IDs');
    } catch (error) {
      debugLogger.error('Failed to cleanup exclude message IDs:', error);
    }
  }

  /**
   * Paginated upload of one contact's messages, with progress and cancellation support.
   * It reads and moves the cloud cursor only. 'incremental' uploads what is new since the cursor and
   * then goes on with an unfinished history. 'full' uploads the whole history again. The media files
   * follow in the background.
   * One upload runs per chat, and MAX_PARALLEL_UPLOADS in all. A second incremental call joins a
   * running one of the same account that does as much, unless it has its own progress or cancel button. Any other call
   * waits for it.
   */
  async syncContactMessagesPaginated(contact: DbContact, options: UploadOptions): Promise<UploadResult> {
    const cancelled: UploadResult = { success: false, messageCount: 0, refusedCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    const chatId = contact.contactInfo?.id;
    if (!chatId) return cancelled;
    const { signal, newOnly = false } = options;
    for (let running = this.uploads.get(contact.id); running; running = this.uploads.get(contact.id)) {
      const doesAsMuch = running.sameAccount() && (newOnly || !running.newOnly);
      if (options.mode === 'incremental' && doesAsMuch && !signal && !options.onProgress) return running.result;
      await untilAborted(running.result, signal);
      if (signal?.aborted) return cancelled;
    }
    const sameAccount = this.watchAccount();
    const result = this.withUploadSlot(() => this.uploadChat(contact.id, chatId, options), signal)
      .then(uploaded => uploaded ?? cancelled)
      .finally(() => this.uploads.delete(contact.id));
    this.uploads.set(contact.id, { result, newOnly, sameAccount });
    return result;
  }

  /** Runs when fewer than MAX_PARALLEL_UPLOADS others do. Returns null if it was cancelled before. */
  private async withUploadSlot<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    if (this.runningUploads < MAX_PARALLEL_UPLOADS) {
      this.runningUploads++;
    } else {
      let start = () => {};
      const place = new Promise<void>(resolve => { start = resolve; });
      this.waitingUploads.push(start);
      await untilAborted(place, signal);
      const position = this.waitingUploads.indexOf(start);
      if (position >= 0) { // cancelled, and it never got a place
        this.waitingUploads.splice(position, 1);
        return null;
      }
    }
    try {
      return await run();
    } finally {
      const next = this.waitingUploads.shift();
      if (next) next(); // takes over the place
      else this.runningUploads--;
    }
  }

  private async uploadChat(contactId: string, chatId: string, options: UploadOptions): Promise<UploadResult> {
    const batchSize = options.batchSize || CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const parseQuoteMsg = options.parseQuoteMsg ?? false;
    const database = getCurrentDatabase();
    const account = currentAccount();
    const sameAccount = this.watchAccount();
    const uploaded = { messageCount: 0, refusedCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    let batchCount = 0;
    let isStopped = false;
    let isOff = false; // a group that is not switched on (any more)
    let from = 0; // a group is uploaded from the moment it was switched on
    let isHistoryNew = false; // its start was read in this run, so it still exists
    let isNewestEmpty = false;
    const refusedNow: string[] = [];

    const cancelled = () => options.signal?.aborted === true;
    const report = (phase: string) => {
      if (!cancelled()) options.onProgress?.({ phase, batchCount, syncedMessages: uploaded.messageCount });
    };
    const save = async (change: (state: DbChatUpload) => DbChatUpload) => {
      if (!sameAccount()) return;
      try {
        await this.changeUploadState(database, account, contactId, change);
      } catch (error) {
        debugLogger.error('Failed to save the upload state of a chat:', error);
      }
    };

    // Reads and uploads one page. Returns its messages that have an ID, or null to end the upload.
    const uploadPage = async (phase: string, read: () => Promise<ChatMessage[]>): Promise<ChatMessage[] | null> => {
      if (cancelled()) return null;
      report(phase);
      const history = await read().catch(error => { throw new ChatFailure(String(error?.message ?? error)); });
      if (cancelled()) return null;
      const start = await uploadsFrom(contactId);
      if (start === null) {
        isOff = true;
        return null;
      }
      const page = history.filter(message => message?.id);
      const messages = await this.withMediaLinks(database, account,
        history.filter(message => isSince(start, message?.timestamp)));
      if (messages.length === 0) return page;
      const sent = messages.filter(message => message?.id);
      const refused = await this.syncChatMessages(messages, sameAccount, options.signal);
      if (!refused) {
        isStopped = true;
        return null;
      }
      if (sameAccount()) await this.noteMissingMedia(database, account, contactId, sent);
      batchCount++;
      uploaded.messageCount += sent.length - refused.length;
      uploaded.refusedCount += refused.length;
      const latest = sent[sent.length - 1];
      if (latest && latest.timestamp > uploaded.lastSyncedMessageTimestamp) {
        uploaded.lastSyncedMessageId = latest.id;
        uploaded.lastSyncedMessageTimestamp = latest.timestamp;
      }
      if (refused.length > 0) {
        refusedNow.push(...refused);
        await save(state => ({
          ...state, refused: [...new Set([...(state.refused ?? []), ...refused])].slice(-MAX_REFUSED_NOTED),
        }));
      }
      report(phase);
      return page;
    };
    const readBefore = (id: string) => () => this.getBeforeSyncMessages(chatId, id, batchSize, parseQuoteMsg, false, true);
    const readAfter = (id: string) => () => this.getIncrementalSyncMessages(chatId, id, batchSize, parseQuoteMsg, false, true);
    const readNewest = () => this.getFirstTimeSyncMessages(chatId, batchSize, parseQuoteMsg, false, true);

    /** Uploads the newest page. What lies between it and the time until is left as the rest of the history. */
    const uploadNewest = async (wantedUntil: number, reset = false): Promise<boolean> => {
      const until = Math.max(wantedUntil, from);
      const page = await uploadPage('fetching', readNewest);
      if (!page) return false;
      const oldest = page[0];
      const latest = page[page.length - 1];
      isNewestEmpty = !oldest;
      await save(current => {
        const { missedSince, missedCount } = current;
        const state: DbChatUpload = reset
          ? { account, chatId: contactId, missedSince, missedCount, refused: refusedNow.slice(-MAX_REFUSED_NOTED) }
          : { ...current };
        if (!oldest) return state;
        state.cursorId = latest.id;
        state.cursorTime = latest.timestamp;
        // Strictly older, because a page border can cut a second in two.
        if (oldest.timestamp >= until) {
          isHistoryNew = true;
          state.backfill = { ...state.backfill, oldestId: oldest.id, until: Math.min(until, state.backfill?.until ?? until) };
        } else if (state.backfill && oldest.timestamp < state.backfill.until) {
          delete state.backfill; // this page covers it
        }
        return state;
      });
      return true;
    };

    const readState = () => this.readUploadState(database, account, contactId);

    const uploadNew = async (contact: DbContact): Promise<boolean> => {
      const state = await readState();
      const full = options.mode === 'full';
      if (full || !state.cursorId) {
        if (!(await uploadNewest(0, full))) return false;
      } else if (state.missedSince !== undefined || (state.cursorTime ?? 0) < from) {
        // A message noted during an upload can be newer than the cursor. Nothing between them may be left out.
        const cursorTime = state.cursorTime ?? state.missedSince ?? 0;
        if (!(await uploadNewest(Math.min(state.missedSince ?? cursorTime, cursorTime)))) return false;
      } else {
        let cursorId = state.cursorId;
        const seen = new Set([cursorId]);
        for (let first = true; ; first = false) {
          // WhatsApp may have deleted the message of the cursor since. Then it finds nothing after it,
          // or fails. The newest page tells what is new, whatever its time.
          let isUnread = false;
          const page: ChatMessage[] | null = await uploadPage('incremental', first
            ? () => readAfter(cursorId)().catch(() => { isUnread = true; return []; })
            : readAfter(cursorId));
          if (!page) return false;
          const latest = page[page.length - 1];
          if (!latest) {
            const hasNews = isUnread || state.preview !== this.previewKey(contact);
            if (first && hasNews && !(await uploadNewest(state.cursorTime ?? 0))) return false;
            break;
          }
          if (seen.has(latest.id)) break;
          cursorId = latest.id;
          seen.add(cursorId);
          await save(current => ({ ...current, cursorId: latest.id, cursorTime: latest.timestamp }));
        }
      }
      if (isNewestEmpty) {
        // WhatsApp shows no message of a chat that has news. What is noted stays for a later try.
        await save(current => ({ ...withFailure(current), emptyPreview: this.previewKey(contact) }));
        return true;
      }
      await save(({ failures: _failures, retryAt: _retryAt, emptyPreview: _emptyPreview, ...current }) => {
        // A message that arrived late during this run is still to come.
        if (current.missedCount === state.missedCount) {
          delete current.missedSince;
          delete current.missedCount;
        }
        return { ...current, preview: this.previewKey(contact) };
      });
      return true;
    };

    const uploadHistory = async (): Promise<boolean> => {
      let backfill = (await readState()).backfill;
      if (!backfill || (!options.force && options.mode !== 'full' && !isDue(backfill))) return true;
      const seen = new Set([backfill.oldestId]);
      const isResumed = !isHistoryNew;
      // WhatsApp also fails when the message to resume from is gone. Every third time, the history starts
      // again from the newest message. The failures stay noted until the end, so this cannot go on and on.
      const { failures = 0, retryAt } = backfill;
      const mayRestart = failures % 3 === 2;
      let isRestarted = false;
      for (let first = true; backfill; first = false) {
        const oldestId: string = backfill.oldestId;
        const until = Math.max(backfill.until, from);
        const page = await uploadPage('syncing', () => readBefore(oldestId)().catch(error => {
          if (!first || !isResumed || !mayRestart) throw error;
          isRestarted = true;
          return [];
        }));
        if (!page) return false;
        const oldest = page[0];
        if (!oldest && first && isResumed) {
          // The start of the history, or that message is gone. Going back from the newest one tells.
          if (!(await uploadNewest(until))) return false;
          if (isNewestEmpty) {
            // That tells nothing about the history, which stays noted for a later try.
            await save(state => (state.backfill ? { ...state, backfill: withFailure(state.backfill) } : state));
            return true;
          }
          const next: DbChatUpload['backfill'] = (await readState()).backfill;
          if (next && next.oldestId !== oldestId) {
            backfill = next;
            seen.add(next.oldestId);
            continue;
          }
          if (next && isRestarted) throw new ChatFailure('WhatsApp cannot read the older messages');
        }
        const noted = isRestarted ? { failures, retryAt } : {};
        backfill = oldest && !seen.has(oldest.id) && oldest.timestamp >= until ? { ...noted, oldestId: oldest.id, until } : undefined;
        if (oldest) seen.add(oldest.id);
        const progress = backfill;
        await save(({ backfill: _done, ...current }) => (progress ? { ...current, backfill: progress } : current));
      }
      return true;
    };

    const finish = (success: boolean): UploadResult => ({ success: success || isOff, ...uploaded, ...(isStopped ? { stopped: true } : {}) });
    let failedPart: 'new' | 'history' = 'new';
    try {
      if (!(await this.canUploadMessages())) {
        isStopped = true;
        return finish(false);
      }
      const contact = await database.contacts.get(contactId);
      if (!contact) return finish(false);
      const start = await uploadsFrom(contactId);
      if (contact.contactInfo.isContactBlocked || start === null) return finish(true);
      from = start;
      await save(state => state); // from now on, noteMessage() finds it
      const state = await readState();
      if (options.mode === 'full' || options.force || (this.hasNews(contact, state) && this.isNewsDue(contact, state))) {
        if (!(await uploadNew(contact))) return finish(false);
        if (isGroupId(contactId) && uploaded.messageCount > 0 && sameAccount()) await this.sendLastText(contactId);
      }
      failedPart = 'history';
      if (!options.newOnly && !(await uploadHistory())) return finish(false);
      report('completed');
      return finish(!cancelled());
    } catch (error) {
      if (cancelled()) return finish(false);
      debugLogger.error('Paginated chat sync failed:', error);
      if (error instanceof ChatFailure) {
        await save(state => {
          if (failedPart === 'new') return { ...withFailure(state), emptyPreview: undefined };
          return state.backfill ? { ...state, backfill: withFailure(state.backfill) } : state;
        });
      }
      return finish(false);
    } finally {
      void this.uploadPendingMedia();
    }
  }
}

export const chatListSyncManager = new ChatListSyncManager();
