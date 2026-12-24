import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { billingService } from '../../src/services/billingService'
import { websocketService } from '../../src/services/websocketService'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'
import { contactCache } from '../../src/utils/database/contactCache'
import { syncUserSettings } from '../../src/services/sync/settingsSyncManager'
import { timeBasedReplySyncManager } from '../../src/services/sync/timeBasedReplySyncManager'
import { campaignSyncManager } from '../../src/services/sync/campaignSyncManager'
import { customTagSyncManager } from '../../src/services/sync/customTagSyncManager'
import { messageSyncManager } from '../../src/services/sync/messageSyncManager'
import { knowledgeSyncManager } from '../../src/services/sync/knowledgeSyncManager'
import { actionSyncManager } from '../../src/services/sync/actionSyncManager'
import { aiPromptSyncManager } from '../../src/services/sync/aiPromptSyncManager'
import { aiAnalysisReportSyncManager } from '../../src/services/sync/aiAnalysisReportSyncManager'
import { mediaSyncManager } from '../../src/services/sync/mediaSyncManager'
import { callLogSyncManager } from '../../src/services/sync/callLogSyncManager'
import { contactSyncManager } from '../../src/services/sync/contactSyncManager'
import { pluginSyncManager } from '../../src/services/sync/pluginSyncManager'
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'

vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }))
let answer: (action: string, params: any) => any
const refuse = (body: unknown) => { throw new Error(JSON.stringify(body)) }

beforeEach(async () => {
  await initializeDatabase('15550000003@c.us', { skipDefaults: true })
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  authService._state.userId = 1
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  vi.spyOn(websocketService, 'isConnected').mockReturnValue(true)
  vi.spyOn(websocketService, 'request').mockImplementation(async (action, params) => ({ success: true, data: { code: 0, data: answer(action, params) } }) as any)
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('no HTTP here'))
})
afterEach(async () => {
  todoSyncManager.cancelRetry()
  // EMAIL_VERIFICATION_REQUIRED reads the plan again from a timer. It must run while the answers are still replaced.
  await new Promise(resolve => setTimeout(resolve, 0))
  vi.restoreAllMocks()
  await Promise.all([db.settings.clear(), db.timeBasedReplies.clear()])
})
afterAll(() => closeAllDatabases())

const managers: Array<[string, { performSync(): Promise<{ status: string }> }]> = [
  ['campaigns', campaignSyncManager], ['custom tags', customTagSyncManager], ['messages', messageSyncManager],
  ['knowledge', knowledgeSyncManager], ['actions', actionSyncManager], ['AI prompts', aiPromptSyncManager],
  ['AI reports', aiAnalysisReportSyncManager], ['media', mediaSyncManager], ['to-dos', todoSyncManager],
  ['time-based replies', timeBasedReplySyncManager as any],
]
const refusals = [
  { code: 500, message: 'Internal error' },
  { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify' },
  { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'Upgrade' },
]
it.each(managers.flatMap(([name, manager]) => refusals.map(body => [name, body.code, manager, body] as const)))(
  'a sync of %s does not succeed after %s, and keeps its position', async (name, code, manager, body) => {
    // UPGRADE_REQUIRED reads the plan again. Without an answer that request goes on into the next tests.
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any)
    answer = () => refuse(body)
    // The to-do sync stops quietly when the plan has no Cloud Sync.
    const status = name === 'to-dos' && code === 'UPGRADE_REQUIRED' ? 'skipped' : 'failed'
    expect((await manager.performSync()).status).toBe(status)
    expect((await db.settings.toArray()).filter(row => /sync/i.test(row.key)).map(row => row.key)).toEqual(['cloudSyncEnabled'])
  })

describe('the timed sync shows no error message and no upgrade window', () => {
  const shown = vi.fn()
  const names = ['api:error', 'billing:paywall-required']
  beforeEach(() => { shown.mockClear(); for (const name of names) window.addEventListener(name, shown) })
  afterEach(() => { for (const name of names) window.removeEventListener(name, shown) })

  const now = new Date()
  const row = { id: 'x1', key: 'language', value: 'es', name: 'One', title: 'One', content: 'One', status: 'draft', tag: 'one', enabled: true, version: 2, createdAt: now, updatedAt: now, timestamp: now }
  const modules: Array<[string, { performSync(): Promise<{ status: string }> }, string]> = [
    ['contacts', contactSyncManager, 'contacts'], ['messages', messageSyncManager, 'messages'],
    ['knowledge', knowledgeSyncManager, 'knowledgeEntries'], ['actions', actionSyncManager, 'actions'],
    ['custom tags', customTagSyncManager, 'customTags'], ['AI prompts', aiPromptSyncManager, 'aiPrompts'],
    ['AI reports', aiAnalysisReportSyncManager, 'aiAnalysisReports'], ['media', mediaSyncManager, 'media'],
    ['media tags', mediaSyncManager, 'mediaTags'], ['campaigns', campaignSyncManager, 'campaigns'],
    ['call logs', callLogSyncManager, 'callLogs'], ['plugins', pluginSyncManager, 'plugins'],
    ['to-dos', todoSyncManager, 'todos'], ['time-based replies', timeBasedReplySyncManager as any, 'timeBasedReplies'],
    ['settings', { performSync: () => syncUserSettings().then(() => ({ status: 'succeeded' }), () => ({ status: 'failed' })) }, 'settings'],
  ]
  it.each(modules.flatMap(([name, manager, table]) => [refusals[0], refusals[2]].map(body => [name, body.code, manager, table, body] as const)))(
    '%s after %s', async (_name, code, manager, table, body) => {
      const status = table === 'todos' && code === 'UPGRADE_REQUIRED' ? 'skipped' : 'failed'
      const writes: string[] = []
      vi.mocked(globalThis.fetch).mockImplementation(async (_url, init) => {
        if (init?.method !== 'GET') writes.push('http')
        return new Response(JSON.stringify(body), { status: 402, headers: { 'content-type': 'application/json' } })
      })
      // The server answers this for every plan.
      vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any)
      // Nothing to upload, so the download is refused.
      answer = () => refuse(body)
      expect((await manager.performSync()).status).toBe(status)
      // The upload is refused.
      await (db as any)[table].put(row)
      contactCache.invalidate()
      try {
        answer = action => {
          // Campaigns and media read something else first. The position is saved as a setting.
          if (action.startsWith('GET')) return { todos: [], serverTime: new Date().toISOString() }
          if (action.includes('/user/settings') && table !== 'settings') return {}
          writes.push(action)
          return refuse(body)
        }
        expect((await manager.performSync()).status).toBe(status)
      } finally {
        await (db as any)[table].clear()
        contactCache.invalidate()
      }
      expect(writes).not.toEqual([])
      expect(shown).not.toHaveBeenCalled()
    })

  it('reading the permissions, which happens every minute', async () => {
    vi.spyOn(apiClient, 'getAuthToken').mockReturnValue('token')
    answer = vi.fn(() => refuse(refusals[0]))
    await authService.getPermissions()
    expect(answer).toHaveBeenCalled()
    expect(shown).not.toHaveBeenCalled()
  })

  it('renewing the sign-in', async () => {
    apiClient.setAuthToken('token')
    try {
      answer = vi.fn(() => refuse(refusals[0]))
      expect(await apiClient.refreshTokenIfNeeded()).toBe('unavailable')
      expect(answer).toHaveBeenCalled()
      expect(shown).not.toHaveBeenCalled()
    } finally {
      apiClient.setAuthToken(null as any)
    }
  })

  it('but a request that the user made does', async () => {
    answer = () => refuse(refusals[0])
    await expect(apiClient.request('/proxy', { method: 'POST' })).rejects.toMatchObject({ status: 500 })
    expect(shown).toHaveBeenCalled()
  })
})

it('settings are not uploaded over the cloud when its settings cannot be read', async () => {
  await db.settings.put({ key: 'language', value: 'es', updatedAt: new Date() } as any)
  const upload = vi.fn()
  answer = action => action.startsWith('GET') ? refuse(refusals[0]) : upload()
  await expect(syncUserSettings()).rejects.toMatchObject({ status: 500 })
  expect(upload).not.toHaveBeenCalled()
})

it('a time-based reply that the cloud does not have is created there', async () => {
  const created: any[] = []
  answer = (action, params) => {
    if (action.startsWith('GET')) return { replies: [] }
    if (action.startsWith('PATCH')) return refuse({ code: 404, message: 'Not found' })
    created.push(params.body)
    return params.body
  }
  await db.timeBasedReplies.put({ id: 'r1', name: 'Night', startTime: '20:00', endTime: '08:00', message: 'Closed', daysOfWeek: [1], enabled: true, version: 1, createdAt: new Date(), updatedAt: new Date() } as any)
  expect(await timeBasedReplySyncManager.performSync()).toMatchObject({ status: 'succeeded', uploaded: 1 })
  expect(created).toMatchObject([{ id: 'r1', name: 'Night' }])
})
