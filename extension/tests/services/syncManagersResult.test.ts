import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  isCloudSyncEnabled: vi.fn(),
  settingGet: vi.fn(),
  settingSet: vi.fn(),
  dbSettingsGet: vi.fn(),
  dbMessagesToArray: vi.fn(),
  dbContactsToArray: vi.fn(),
  dbCallLogsToArray: vi.fn(),
  dbMediaToArray: vi.fn(),
  dbMediaTagsToArray: vi.fn(),
  dbUtilsGetSetting: vi.fn(),
  dbUtilsSetSetting: vi.fn(),
  dbUtilsGetContacts: vi.fn(),
  dbUtilsExcludeGetBeforeTime: vi.fn(),
  dbUtilsChatLastBuildMap: vi.fn(),
  dbUtilsChatLastExtract: vi.fn(),
  localCampaignsList: vi.fn(),
  localCampaignsGet: vi.fn(),
  localCampaignsCreate: vi.fn(),
  localCampaignsUpdate: vi.fn(),
  localTimeRepliesList: vi.fn(),
  localTimeRepliesGet: vi.fn(),
  localTimeRepliesCreate: vi.fn(),
  localTimeRepliesUpdate: vi.fn(),
  remoteTimeRepliesList: vi.fn(),
  remoteTimeRepliesCreate: vi.fn(),
  remoteTimeRepliesUpdate: vi.fn(),
  hybridContactsUpdate: vi.fn(),
  providerCallLogsBulkUpsert: vi.fn(),
  waRequest: vi.fn(),
  isAuthenticated: vi.fn(),
}));

vi.mock('../../src/services/appStartupManager', () => ({
  appStartupManager: {
    triggerSync: vi.fn(),
  },
}));

vi.mock('../../src/services/syncTimeManager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/syncTimeManager')>();
  return {
    ...actual,
    isCloudSyncEnabled: mocks.isCloudSyncEnabled,
  };
});

vi.mock('../../src/services/settingService', () => ({
  settingService: {
    getSetting: mocks.settingGet,
    setSetting: mocks.settingSet,
  },
}));

vi.mock('../../src/services/authService', () => ({
  authService: {
    isAuthenticated: mocks.isAuthenticated,
  },
}));

vi.mock('../../src/services/whatsapp', () => ({
  default: { request: mocks.waRequest },
  whatsappService: { request: mocks.waRequest },
}));

vi.mock('../../src/services/dataProvider', () => ({
  getDataProvider: () => ({
    campaigns: {
      list: mocks.localCampaignsList,
    },
    callLogs: {
      bulkUpsert: mocks.providerCallLogsBulkUpsert,
    },
  }),
  localDataProvider: {
    campaigns: {
      get: mocks.localCampaignsGet,
      create: mocks.localCampaignsCreate,
      update: mocks.localCampaignsUpdate,
    },
    timeBasedReplies: {
      list: mocks.localTimeRepliesList,
      get: mocks.localTimeRepliesGet,
      create: mocks.localTimeRepliesCreate,
      update: mocks.localTimeRepliesUpdate,
    },
  },
  remoteDataProvider: {
    timeBasedReplies: {
      list: mocks.remoteTimeRepliesList,
      create: mocks.remoteTimeRepliesCreate,
      update: mocks.remoteTimeRepliesUpdate,
    },
  },
  hybridDataProvider: {
    contacts: {
      update: mocks.hybridContactsUpdate,
    },
  },
  useRemoteDataProvider: vi.fn(),
  useLocalDataProvider: vi.fn(),
}));

vi.mock('../../src/services/dataProviders/localProvider', () => ({
  localDataProvider: {
    campaigns: {
      get: mocks.localCampaignsGet,
      create: mocks.localCampaignsCreate,
      update: mocks.localCampaignsUpdate,
    },
  },
}));

vi.mock('../../src/utils/database', () => ({
  db: {
    settings: { get: mocks.dbSettingsGet },
    messages: { toArray: mocks.dbMessagesToArray },
    contacts: { toArray: mocks.dbContactsToArray },
    callLogs: { toArray: mocks.dbCallLogsToArray },
    media: { toArray: mocks.dbMediaToArray },
    mediaTags: { toArray: mocks.dbMediaTagsToArray },
  },
  dbUtils: {
    getSetting: mocks.dbUtilsGetSetting,
    setSetting: mocks.dbUtilsSetSetting,
    getContacts: mocks.dbUtilsGetContacts,
    excludeMessageIds: {
      getBeforeTime: mocks.dbUtilsExcludeGetBeforeTime,
    },
    chatLastMessages: {
      buildLastMessageIdMap: mocks.dbUtilsChatLastBuildMap,
      extractAndStoreFromChatMessagesMap: mocks.dbUtilsChatLastExtract,
    },
  },
}));

import { apiClient } from '../../src/services/apiClient';
import { contactSyncManager } from '../../src/services/sync/contactSyncManager';
import { messageSyncManager } from '../../src/services/sync/messageSyncManager';
import { campaignSyncManager } from '../../src/services/sync/campaignSyncManager';
import { timeBasedReplySyncManager } from '../../src/services/sync/timeBasedReplySyncManager';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { callLogSyncManager } from '../../src/services/sync/callLogSyncManager';
import { mediaSyncManager } from '../../src/services/sync/mediaSyncManager';
import { syncManager } from '../../src/services/sync/syncManager';

describe('sync managers result reporting and last-sync time protection', () => {
  let apiRequestSpy: { mockRestore: () => void } | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiRequest.mockReset();
    apiRequestSpy = vi.spyOn(apiClient, 'request').mockImplementation(((...args: unknown[]) =>
      mocks.apiRequest(...args)) as typeof apiClient.request);
    mocks.isCloudSyncEnabled.mockResolvedValue(true);
    mocks.isAuthenticated.mockReturnValue(true);
    mocks.settingGet.mockResolvedValue(null);
    mocks.settingSet.mockResolvedValue(undefined);
    mocks.dbSettingsGet.mockResolvedValue(null);
    mocks.dbUtilsGetSetting.mockResolvedValue(null);
    mocks.dbUtilsSetSetting.mockResolvedValue(undefined);
    mocks.dbUtilsGetContacts.mockResolvedValue([]);
    mocks.dbMessagesToArray.mockResolvedValue([]);
    mocks.dbContactsToArray.mockResolvedValue([]);
    mocks.dbCallLogsToArray.mockResolvedValue([]);
    mocks.dbMediaToArray.mockResolvedValue([]);
    mocks.dbMediaTagsToArray.mockResolvedValue([]);
    mocks.dbUtilsExcludeGetBeforeTime.mockResolvedValue([]);
    mocks.dbUtilsChatLastBuildMap.mockResolvedValue({});
    mocks.dbUtilsChatLastExtract.mockResolvedValue(undefined);
    mocks.localCampaignsList.mockResolvedValue([]);
    mocks.localCampaignsGet.mockResolvedValue(null);
    mocks.localTimeRepliesList.mockResolvedValue([]);
    mocks.remoteTimeRepliesList.mockResolvedValue([]);
    mocks.hybridContactsUpdate.mockResolvedValue(undefined);
    mocks.providerCallLogsBulkUpsert.mockResolvedValue({ addedIds: [], updatedIds: [] });
    mocks.apiRequest.mockResolvedValue({ data: {} });
    (contactSyncManager as any).syncing = false;
    (messageSyncManager as any).syncing = false;
    (campaignSyncManager as any).issyncing = false;
    (timeBasedReplySyncManager as any).issyncing = false;
    (chatListSyncManager as any).syncing = false;
    (callLogSyncManager as any).syncing = false;
    (mediaSyncManager as any).syncing = false;
    (syncManager as any).userAuth = null;
    (syncManager as any).syncInProgress = false;
    (syncManager as any).isOnline = true;
    (syncManager as any).progressCallback = null;
  });

  afterEach(() => {
    apiRequestSpy?.mockRestore();
    apiRequestSpy = null;
    callLogSyncManager.setDeviceLogFetcher(null);
    (syncManager as any).userAuth = null;
    (syncManager as any).syncInProgress = false;
    (syncManager as any).progressCallback = null;
  });

  it('contactSyncManager reports failed without advancing last-sync time, skipped when busy, succeeded on ok', async () => {
    mocks.apiRequest.mockRejectedValueOnce(new Error('network down'));

    await expect(contactSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(mocks.dbUtilsSetSetting).not.toHaveBeenCalled();

    (contactSyncManager as any).syncing = true;
    await expect(contactSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    (contactSyncManager as any).syncing = false;

    mocks.apiRequest.mockResolvedValueOnce({ data: { contacts: [] } });
    await expect(contactSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(mocks.dbUtilsSetSetting).toHaveBeenCalledWith('cloudContactsLastSync', expect.any(String));
  });

  it('messageSyncManager reports failed without advancing last-sync time and skipped when disabled or busy', async () => {
    mocks.isCloudSyncEnabled.mockResolvedValueOnce(false);
    await expect(messageSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });

    mocks.apiRequest.mockRejectedValueOnce(new Error('pull failed'));
    await expect(messageSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(mocks.settingSet).not.toHaveBeenCalled();

    (messageSyncManager as any).syncing = true;
    await expect(messageSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
  });

  it('campaignSyncManager fails on remote fetch error and does not treat it as empty or advance last-sync time', async () => {
    mocks.localCampaignsList.mockResolvedValue([
      {
        id: 'cmp-1',
        name: 'Launch',
        status: 'draft',
        contactIds: [],
        updatedAt: new Date('2026-12-20T00:00:00Z'),
        version: 1,
      },
    ]);
    mocks.apiRequest.mockRejectedValueOnce(new Error('remote fetch 503'));

    const result = await campaignSyncManager.syncAll();

    expect(result.status).toBe('failed');
    expect(result.errors.length).toBeGreaterThan(0);
    // Must not upload or advance last sync when remote fetch failed.
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.settingSet).not.toHaveBeenCalled();
  });

  it('campaignSyncManager fails when one upload batch fails and does not advance last-sync time', async () => {
    mocks.localCampaignsList.mockResolvedValue([
      { id: 'cmp-1', name: 'Batch1', status: 'draft', contactIds: [], updatedAt: new Date(), version: 1 },
      { id: 'cmp-2', name: 'Batch2', status: 'draft', contactIds: [], updatedAt: new Date(), version: 1 },
    ]);
    mocks.apiRequest
      .mockResolvedValueOnce({ data: { campaigns: [] } }) // remote list
      .mockResolvedValueOnce({ data: {} }) // cmp-1 succeeds
      .mockRejectedValueOnce(new Error('batch 2 failed')); // cmp-2 fails

    const result = await campaignSyncManager.syncAll({ batchSize: 1 });

    expect(result.status).toBe('failed');
    expect(result.uploaded).toBe(1);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(mocks.settingSet).not.toHaveBeenCalled();
  });

  it('campaignSyncManager returns skipped when already running without throwing, and advances last-sync on success', async () => {
    (campaignSyncManager as any).issyncing = true;
    const skipped = await campaignSyncManager.syncAll();
    expect(skipped.status).toBe('skipped');
    (campaignSyncManager as any).issyncing = false;

    mocks.apiRequest.mockResolvedValueOnce({ data: { campaigns: [] } });
    const ok = await campaignSyncManager.syncAll();
    expect(ok.status).toBe('succeeded');
    expect(mocks.settingSet).toHaveBeenCalledWith('campaign_last_sync_time', expect.any(String));
  });

  it('timeBasedReplySyncManager reports partial item failure as failed and busy/disabled as skipped without throwing', async () => {
    mocks.localTimeRepliesList.mockResolvedValue([
      { id: 'r-1', name: 'A', startTime: '09:00', endTime: '10:00', message: 'hi', daysOfWeek: [1], enabled: true, version: 1 },
      { id: 'r-2', name: 'B', startTime: '10:00', endTime: '11:00', message: 'yo', daysOfWeek: [2], enabled: true, version: 1 },
    ]);
    mocks.remoteTimeRepliesList.mockResolvedValue([]);
    mocks.remoteTimeRepliesUpdate
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('upload failed'));

    const partial = await timeBasedReplySyncManager.syncAll({ batchSize: 1 });
    expect(partial.status).toBe('failed');
    expect(partial.uploaded).toBe(1);
    expect(partial.errors.length).toBeGreaterThan(0);

    (timeBasedReplySyncManager as any).issyncing = true;
    await expect(timeBasedReplySyncManager.syncAll()).resolves.toMatchObject({ status: 'skipped' });
    (timeBasedReplySyncManager as any).issyncing = false;

    mocks.isCloudSyncEnabled.mockResolvedValueOnce(false);
    await expect(timeBasedReplySyncManager.syncAll()).resolves.toMatchObject({ status: 'skipped' });
  });

  it('chatListSyncManager counts per-chat failures as failed without advancing last-sync time and continues other chats', async () => {
    const contactA = {
      id: 'chat-a@c.us',
      contactInfo: { id: 'chat-a@c.us', hasChat: true, preview: { t: 200 } },
      customData: {},
    };
    const contactB = {
      id: 'chat-b@c.us',
      contactInfo: { id: 'chat-b@c.us', hasChat: true, preview: { t: 200 } },
      customData: {},
    };
    mocks.dbContactsToArray.mockResolvedValue([contactA, contactB]);
    mocks.waRequest
      .mockResolvedValueOnce([{ id: 'm1', timestamp: 200 }])
      .mockResolvedValueOnce([{ id: 'm2', timestamp: 200 }]);
    mocks.apiRequest
      .mockRejectedValueOnce(new Error('chat A upload failed'))
      .mockResolvedValueOnce({ data: {} });

    const result = await chatListSyncManager.syncAll();

    expect(result).toEqual({ status: 'failed' });
    // Second chat was still attempted even though first failed
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(mocks.settingSet).not.toHaveBeenCalledWith('chatListLastSync', expect.any(String));
  });

  it('chatListSyncManager fails when fetching messages from WhatsApp rejects and reports skipped when busy', async () => {
    const contactA = {
      id: 'chat-a@c.us',
      contactInfo: { id: 'chat-a@c.us', hasChat: true, preview: { t: 200 } },
      customData: {},
    };
    mocks.dbContactsToArray.mockResolvedValue([contactA]);
    mocks.waRequest.mockRejectedValueOnce(new Error('WPP unavailable'));

    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(mocks.settingSet).not.toHaveBeenCalledWith('chatListLastSync', expect.any(String));

    (chatListSyncManager as any).syncing = true;
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    (chatListSyncManager as any).syncing = false;

    // Legacy performSync also reports failed on GET_ALL_CHAT_MESSAGES failure
    mocks.waRequest.mockRejectedValueOnce(new Error('legacy fetch failed'));
    await expect(chatListSyncManager.performSync()).resolves.toEqual({ status: 'failed' });
    expect(mocks.settingSet).not.toHaveBeenCalledWith('chatListLastSync', expect.any(String));
  });

  it('chatListSyncManager saves cursor once when an older page fails in full mode, reports failed without completed phase, and next sync runs incrementally', async () => {
    const contact: any = {
      id: 'chat-paginated@c.us',
      contactInfo: { id: 'chat-paginated@c.us', hasChat: true, preview: { t: 200 } },
      customData: {},
    };
    const firstPage = [
      { id: 'm1', timestamp: 100 },
      { id: 'm2', timestamp: 200 },
    ];
    const progressPhases: string[] = [];

    mocks.waRequest
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new Error('older page fetch failed'));

    const firstResult = await chatListSyncManager.syncContactMessagesPaginated(contact, {
      mode: 'full',
      batchSize: 2,
      parseQuoteMsg: false,
      download: false,
      onProgress: ({ phase }) => progressPhases.push(phase),
    });

    expect(firstResult).toEqual({
      success: false,
      messageCount: 2,
      lastSyncedMessageId: 'm2',
      lastSyncedMessageTimestamp: 200,
    });
    expect(mocks.hybridContactsUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.hybridContactsUpdate).toHaveBeenCalledWith('chat-paginated@c.us', {
      lastSyncedMessageId: 'm2',
      lastSyncedMessageTimestamp: 200,
    });
    expect(progressPhases).toContain('fetching');
    expect(progressPhases).toContain('syncing');
    expect(progressPhases).not.toContain('completed');
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest).toHaveBeenCalledWith('/user/sync/chat-messages', {
      method: 'POST',
      body: { messages: firstPage },
    });

    // Apply the persisted cursor and simulate a newer message on the next sync.
    const savedPatch = mocks.hybridContactsUpdate.mock.calls[0][1];
    const updatedContact: any = {
      ...contact,
      contactInfo: { ...contact.contactInfo, preview: { t: 300 } },
      customData: { ...contact.customData, ...savedPatch },
    };
    const incrementalPage = [{ id: 'm3', timestamp: 300 }];

    mocks.waRequest.mockClear();
    mocks.apiRequest.mockClear();
    mocks.hybridContactsUpdate.mockClear();
    mocks.waRequest.mockResolvedValueOnce(incrementalPage);

    const nextResult = await chatListSyncManager.syncContactMessages(updatedContact, 2, false, false, false);

    expect(nextResult.success).toBe(true);
    expect(nextResult.isFirstSync).toBe(false);
    expect(nextResult.hasNewMessages).toBe(true);
    expect(nextResult.messageCount).toBe(1);
    expect(mocks.waRequest).toHaveBeenCalledTimes(1);
    expect(mocks.waRequest).toHaveBeenCalledWith('GET_CHAT_MESSAGES_HISTORY', {
      chatId: 'chat-paginated@c.us',
      options: {
        direction: 'after',
        id: 'm2',
        count: 2,
      },
      parseQuoteMsg: false,
      download: false,
    });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest).toHaveBeenCalledWith('/user/sync/chat-messages', {
      method: 'POST',
      body: { messages: incrementalPage },
    });
  });

  it('chatListSyncManager saves cloud cursor once when an older page fails during syncAll, reports failed, and avoids re-uploading first page on next sync', async () => {
    const firstPage = Array.from({ length: 200 }, (_, index) => ({
      id: `m${index + 1}`,
      timestamp: 100 + index,
    }));
    const newest = firstPage[firstPage.length - 1];
    const contact: any = {
      id: 'chat-cloud@c.us',
      contactInfo: { id: 'chat-cloud@c.us', hasChat: true, preview: { t: newest.timestamp } },
      customData: {},
    };

    mocks.dbContactsToArray.mockResolvedValue([contact]);
    mocks.waRequest
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new Error('second cloud page failed'));

    const firstSync = await chatListSyncManager.syncAll();

    expect(firstSync).toEqual({ status: 'failed' });
    expect(mocks.hybridContactsUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.hybridContactsUpdate).toHaveBeenCalledWith('chat-cloud@c.us', {
      lastSyncedCloudMessageId: newest.id,
      lastSyncedCloudMessageTimestamp: newest.timestamp,
    });
    expect(mocks.settingSet).not.toHaveBeenCalledWith('chatListLastSync', expect.any(String));

    const savedCloudPatch = mocks.hybridContactsUpdate.mock.calls[0][1];
    const updatedContact: any = {
      ...contact,
      customData: { ...contact.customData, ...savedCloudPatch },
    };

    mocks.dbContactsToArray.mockResolvedValue([updatedContact]);
    mocks.waRequest.mockClear();
    mocks.apiRequest.mockClear();
    mocks.hybridContactsUpdate.mockClear();

    const secondSync = await chatListSyncManager.syncAll();

    expect(secondSync).toEqual({ status: 'succeeded' });
    expect(mocks.waRequest).not.toHaveBeenCalled();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });

  it('chatListSyncManager does not save cursor when the first page or an upload fails in paginated full mode', async () => {
    const contact: any = {
      id: 'chat-err@c.us',
      contactInfo: { id: 'chat-err@c.us', hasChat: true, preview: { t: 200 } },
      customData: {},
    };

    mocks.waRequest.mockRejectedValueOnce(new Error('first page failed'));
    const firstPageFailure = await chatListSyncManager.syncContactMessagesPaginated(contact, {
      mode: 'full',
      batchSize: 2,
    });
    expect(firstPageFailure.success).toBe(false);
    expect(mocks.hybridContactsUpdate).not.toHaveBeenCalled();

    mocks.waRequest.mockResolvedValueOnce([
      { id: 'm1', timestamp: 100 },
      { id: 'm2', timestamp: 200 },
    ]);
    mocks.apiRequest.mockRejectedValueOnce(new Error('upload failed'));
    const uploadFailure = await chatListSyncManager.syncContactMessagesPaginated(contact, {
      mode: 'full',
      batchSize: 2,
    });
    expect(uploadFailure.success).toBe(false);
    expect(mocks.hybridContactsUpdate).not.toHaveBeenCalled();
  });

  it('callLogSyncManager fails without advancing last-sync time when device fetch fails', async () => {
    callLogSyncManager.setDeviceLogFetcher(vi.fn().mockRejectedValue(new Error('device fetch failed')));
    mocks.apiRequest.mockResolvedValue({ data: { logs: [] } });

    const result = await callLogSyncManager.syncRecentFromDevice(50);

    expect(result).toEqual({ status: 'failed' });
    expect(mocks.settingSet).not.toHaveBeenCalledWith('cloudCallLogsLastSync', expect.any(String));

    (callLogSyncManager as any).syncing = true;
    await expect(callLogSyncManager.syncRecentFromDevice(50)).resolves.toEqual({ status: 'skipped' });
  });

  it('mediaSyncManager reports failed without advancing media last-sync time when media pull fails', async () => {
    mocks.apiRequest
      .mockResolvedValueOnce({ data: { tags: [] } }) // media tags pull succeeds
      .mockRejectedValueOnce(new Error('media pull failed')); // media pull fails

    const result = await mediaSyncManager.syncAll();

    expect(result).toEqual({ status: 'failed' });
    expect(mocks.settingSet).not.toHaveBeenCalledWith('cloudMediaLastSync', expect.any(String));
  });

  it('syncManager campaign path rejects when campaign sync fails or is skipped, and resolves on success', async () => {
    mocks.apiRequest.mockRejectedValueOnce(new Error('remote fetch 503'));
    await expect((syncManager as any).syncCampaigns()).rejects.toThrow('Campaign sync failed');

    (campaignSyncManager as any).issyncing = true;
    await expect((syncManager as any).syncCampaigns()).rejects.toThrow('Campaign sync is already in progress');
    (campaignSyncManager as any).issyncing = false;

    mocks.apiRequest.mockResolvedValueOnce({ data: { campaigns: [] } });
    await expect((syncManager as any).syncCampaigns()).resolves.toBeUndefined();
  });

  it('syncManager.performFullSync returns false and reports error when campaign sync fails', async () => {
    const progressEvents: Array<{ phase: string; message: string }> = [];
    syncManager.setProgressCallback((progress) => {
      progressEvents.push({ phase: progress.phase, message: progress.message });
    });
    (syncManager as any).isOnline = true;
    (syncManager as any).syncInProgress = false;
    (syncManager as any).userAuth = {
      permissions: {
        pages: {
          contacts: false,
          messages: false,
          todos: false,
          knowledge: false,
          campaigns: true,
        },
      },
    };
    mocks.apiRequest.mockRejectedValueOnce(new Error('sensitive backend error'));

    await expect(syncManager.performFullSync()).resolves.toBe(false);
    expect(progressEvents.some((event) => event.phase === 'error')).toBe(true);
    expect(progressEvents.some((event) => event.message.includes('sensitive backend error'))).toBe(false);
  });
});
