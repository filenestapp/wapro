import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resetModuleSyncTime: vi.fn(),
  contactSyncAll: vi.fn(),
  messageSyncAll: vi.fn(),
  todoSyncAll: vi.fn(),
  knowledgeSyncAll: vi.fn(),
  campaignSyncAll: vi.fn(),
  customTagSyncAll: vi.fn(),
  actionSyncAll: vi.fn(),
  mediaSyncAll: vi.fn(),
  aiAnalysisReportSyncAll: vi.fn(),
  aiPromptSyncAll: vi.fn(),
  pluginSyncAll: vi.fn(),
  chatListPerformSync: vi.fn(),
  chatListSyncAll: vi.fn(),
  callLogSyncAll: vi.fn(),
}))

vi.mock('../../src/services/syncTimeManager', () => ({
  resetModuleSyncTime: mocks.resetModuleSyncTime,
}))

vi.mock('../../src/services/sync/contactSyncManager', () => ({
  contactSyncManager: { syncAll: mocks.contactSyncAll },
}))
vi.mock('../../src/services/sync/messageSyncManager', () => ({
  messageSyncManager: { syncAll: mocks.messageSyncAll },
}))
vi.mock('../../src/services/sync/todoSyncManager', () => ({
  todoSyncManager: { syncAll: mocks.todoSyncAll },
}))
vi.mock('../../src/services/sync/knowledgeSyncManager', () => ({
  knowledgeSyncManager: { syncAll: mocks.knowledgeSyncAll },
}))
vi.mock('../../src/services/sync/campaignSyncManager', () => ({
  campaignSyncManager: { syncAll: mocks.campaignSyncAll },
}))
vi.mock('../../src/services/sync/customTagSyncManager', () => ({
  customTagSyncManager: { syncAll: mocks.customTagSyncAll },
}))
vi.mock('../../src/services/sync/actionSyncManager', () => ({
  actionSyncManager: { syncAll: mocks.actionSyncAll },
}))
vi.mock('../../src/services/sync/mediaSyncManager', () => ({
  mediaSyncManager: { syncAll: mocks.mediaSyncAll },
}))
vi.mock('../../src/services/sync/aiAnalysisReportSyncManager', () => ({
  aiAnalysisReportSyncManager: { syncAll: mocks.aiAnalysisReportSyncAll },
}))
vi.mock('../../src/services/sync/aiPromptSyncManager', () => ({
  aiPromptSyncManager: { syncAll: mocks.aiPromptSyncAll },
}))
vi.mock('../../src/services/sync/pluginSyncManager', () => ({
  pluginSyncManager: { syncAll: mocks.pluginSyncAll },
}))
vi.mock('../../src/services/sync/chatListSyncManager', () => ({
  chatListSyncManager: {
    performSync: mocks.chatListPerformSync,
    syncAll: mocks.chatListSyncAll,
  },
}))
vi.mock('../../src/services/sync/callLogSyncManager', () => ({
  callLogSyncManager: { syncAll: mocks.callLogSyncAll },
}))

import {
  canRunModuleFullSync,
  runModuleFullSync,
} from '../../src/services/sync/moduleFullSyncService'

describe('moduleFullSyncService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('resets the module sync time before running the module sync handler', async () => {
    const module = { key: 'contacts', name: 'Contacts', storageKey: 'cloudContactsLastSync' }

    await runModuleFullSync(module)

    expect(mocks.resetModuleSyncTime).toHaveBeenCalledWith(module)
    expect(mocks.contactSyncAll).toHaveBeenCalledOnce()
  })

  it('uses the full chat message sync entry instead of the incremental syncAll path', async () => {
    await runModuleFullSync({ key: 'chatList', name: 'Chat Messages', storageKey: 'chatListLastSync' })

    expect(mocks.chatListPerformSync).toHaveBeenCalledOnce()
    expect(mocks.chatListSyncAll).not.toHaveBeenCalled()
  })

  it('supports call log full sync', async () => {
    const module = { key: 'callLogs', name: 'Call Logs', storageKey: 'cloudCallLogsLastSync' }

    expect(canRunModuleFullSync(module)).toBe(true)
    await runModuleFullSync(module)

    expect(mocks.callLogSyncAll).toHaveBeenCalledOnce()
  })
})
