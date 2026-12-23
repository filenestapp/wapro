import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authService } from '../../src/services/authService'
import { websocketService } from '../../src/services/websocketService'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'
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
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'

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
    answer = () => refuse(body)
    // The to-do sync stops quietly when the plan has no Cloud Sync.
    const status = name === 'to-dos' && code === 'UPGRADE_REQUIRED' ? 'skipped' : 'failed'
    expect((await manager.performSync()).status).toBe(status)
    expect((await db.settings.toArray()).filter(row => /sync/i.test(row.key)).map(row => row.key)).toEqual(['cloudSyncEnabled'])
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
