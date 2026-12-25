import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APIError, apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { syncQueue } from '../../src/services/dataProviders/syncQueue'
import ScheduledCampaignManager from '../../src/services/scheduledCampaignManager'
import { createSendCampaignMessage } from '../../src/services/sendCampaignMessage'
import { campaignSyncManager } from '../../src/services/sync/campaignSyncManager'
import { timeBasedReplySyncManager } from '../../src/services/sync/timeBasedReplySyncManager'
import whatsappService from '../../src/services/whatsapp'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }))

/** The rules of cloud_campaign_service.go and cloud_time_based_reply_service.go. */
let campaigns: Map<string, any>
let replies: Map<string, any>
let offline: boolean
let sent: string[]
let databases = 0

const missing = () => { throw new APIError('Not found', 404, 404, null, false) }
function answer(path: string, { method = 'GET', body }: any = {}): any {
  if (offline) throw new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false)
  const url = new URL(path, 'http://x')
  const [, , kind, last] = url.pathname.split('/')
  const updatedAt = new Date().toISOString()
  if (kind === 'campaigns' || last === 'campaigns' || url.pathname.startsWith('/user/sync/campaigns/')) {
    const id = url.pathname.startsWith('/user/sync/campaigns/') ? url.pathname.split('/')[4] : kind === 'sync' ? undefined : last ?? body?.id
    const row = id && campaigns.get(id)
    if (method === 'GET' && !id) return { campaigns: [...campaigns.values()].filter(item => item.updatedAt > (url.searchParams.get('since') ?? '')) }
    if (kind === 'campaigns' && last && (!row || row.deleted)) return missing()
    if (method === 'GET') return row
    if (!row?.deleted) campaigns.set(id!, { deleted: false, ...row, ...body, updatedAt })
    return campaigns.get(id!)
  }
  if (kind === 'timebased-replies') {
    if (method === 'GET') return { replies: [...replies.values()] }
    const id = last ?? body.id
    const row = replies.get(id)
    if (row?.deleted && (body.version ?? 0) < row.version) return row
    replies.set(id, { ...row, ...body, id, deleted: false, updatedAt })
    return replies.get(id)
  }
  return {}
}
const inPortal = (rows: Map<string, any>, id: string, fields: any) =>
  rows.set(id, { ...rows.get(id), ...fields, version: rows.get(id).version + 1, updatedAt: new Date().toISOString() })

const contacts = ['1@c.us', '2@c.us', '3@c.us']
const plan = (fields = {}) => hybridDataProvider.campaigns.create({
  id: 'c', name: 'Offer', status: 'scheduled', scheduledAt: new Date(Date.now() - 1000), contactIds: contacts, messageContent: 'Hello',
  contactResults: contacts.map(contactId => ({ contactId, status: 'pending' })), ...fields,
} as any)
const check = () => new ScheduledCampaignManager().checkScheduledCampaigns()
const inMinutes = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  campaigns = new Map(); replies = new Map(); offline = false; sent = []
  await initializeDatabase(`portal-deletions-${databases++}`)
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  await db.contacts.bulkAdd(contacts.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
  await syncQueue.clearQueue()
  hybridDataProvider.setOnlineStatus(true)
  hybridDataProvider.setSyncEnabled(true)
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({
    ...state, userId: 1, userAuth: { tenant: { id: 10 } }, lastPermissions: { operations: { 'bulk-message:send': true } },
  }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, options: any) =>
    ({ code: 0, data: JSON.parse(JSON.stringify(answer(path, options))) })) as any)
  vi.spyOn(whatsappService, 'request').mockImplementation((async (_type: string, payload: any) => {
    sent.push(payload.contactId)
    return { messageSendResult: 'OK', id: `m${sent.length}` }
  }) as any)
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })
afterAll(() => closeAllDatabases())

describe('a campaign deleted in the portal', () => {
  const noDelay = (sender: any) => Object.assign(sender, { makeDelay: async () => inMinutes(1) })

  it('is not sent at its time, and leaves the device', async () => {
    await plan()
    inPortal(campaigns, 'c', { deleted: true })
    await check()
    expect(sent).toEqual([])
    expect(await db.campaigns.get('c')).toBeUndefined()
    expect(campaigns.get('c').deleted).toBe(true)
  })

  it('waits while the cloud does not answer', async () => {
    await plan()
    inPortal(campaigns, 'c', { deleted: true })
    offline = true
    await check()
    expect(sent).toEqual([])
    expect((await db.campaigns.get('c'))?.status).toBe('scheduled')
    offline = false
    await check()
    expect(sent).toEqual([])
    expect(await db.campaigns.get('c')).toBeUndefined()
  })

  it.each(['/user/campaigns/', '/user/sync/campaigns'])('does not hold up anything when %s gets no answer', async hanging => {
    const wait = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: any, ms: number, ...rest: any[]) => wait(run, ms === 15_000 ? 20 : ms, ...rest)) as any)
    await plan()
    await plan({ id: 'd' })
    const running = await plan({ id: 'running', status: 'running' })
    for (const id of ['c', 'd', 'running']) if (hanging.includes('sync')) campaigns.delete(id)
    const signals: AbortSignal[] = []
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any = {}) => {
      if (!path.startsWith(hanging) || (options.method ?? 'GET') !== 'GET') return { code: 0, data: JSON.parse(JSON.stringify(answer(path, options))) }
      signals.push(options.signal)
      return new Promise(() => {})
    }) as any)

    await check()
    expect(sent).toEqual([])
    expect((await db.campaigns.toArray()).map(row => row.status)).toEqual(['scheduled', 'scheduled', 'running'])
    expect(signals).toHaveLength(2)

    // It started before, so it goes on.
    await noDelay(createSendCampaignMessage(running, 10)).process()
    expect(sent).toEqual(contacts)
    expect(signals.every(signal => signal.aborted)).toBe(true)
  })

  it.each([
    ['cancelled', () => hybridDataProvider.campaigns.cancel('c')],
    ['moved', () => hybridDataProvider.campaigns.update('c', { scheduledAt: new Date(Date.now() + 3_600_000) } as any)],
    ['edited', () => hybridDataProvider.campaigns.update('c', { messageContent: 'New' } as any)],
    ['sent by another window', () => hybridDataProvider.campaigns.update('c', { status: 'completed' } as any)],
    ['started by another window', () => hybridDataProvider.campaigns.update('c', { status: 'running', resumedAt: new Date() } as any)],
  ])('is not sent as it was when it is %s before the cloud answers', async (_case, change) => {
    await plan()
    const request = vi.mocked(apiClient.request).getMockImplementation()!
    let after: any
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any = {}) => {
      if (!after && path.startsWith('/user/campaigns/c') && (options.method ?? 'GET') === 'GET') {
        after = true
        await change()
        after = await db.campaigns.get('c')
      }
      return request(path, options)
    }) as any)
    await check()
    expect(after.id).toBe('c')
    expect(sent).toEqual([])
    expect(await db.campaigns.get('c')).toMatchObject({ status: after.status, scheduledAt: after.scheduledAt })
  })

  it('is not sent when the user signs out before the cloud answers', async () => {
    await plan()
    const request = vi.mocked(apiClient.request).getMockImplementation()!
    let asked = false
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any = {}) => {
      if (path.startsWith('/user/campaigns/c') && (options.method ?? 'GET') === 'GET') {
        asked = true
        vi.mocked(authService.getState).mockReturnValue({ ...authService.getState(), userId: 2 } as any)
      }
      return request(path, options)
    }) as any)
    await check()
    expect(asked).toBe(true)
    expect(sent).toEqual([])
    expect((await db.campaigns.get('c'))?.status).toBe('scheduled')
  })

  it('stops while it is being sent', async () => {
    const progress = vi.fn()
    const sender = noDelay(createSendCampaignMessage(await plan({ status: 'running' }), 10, progress))
    sender.makeDelay = async () => {
      inMinutes(1)
      inPortal(campaigns, 'c', { deleted: true })
    }
    expect(await sender.process()).toMatchObject({ status: 'failed', failureReason: expect.any(String) })
    expect(sent).toEqual(['1@c.us'])
    expect(progress.mock.lastCall![0].campaign.status).toBe('failed')
    expect(await db.campaigns.get('c')).toBeUndefined()
    expect(campaigns.get('c').deleted).toBe(true)
  })

  it('stops when the sync or the user removes it here while it is being sent', async () => {
    const sender = noDelay(createSendCampaignMessage(await plan({ status: 'running' }), 10))
    sender.makeDelay = async () => { await db.campaigns.delete('c') }
    expect((await sender.process()).status).toBe('failed')
    expect(sent).toEqual(['1@c.us'])
  })

  it('leaves the device with the sync, also when it changed here', async () => {
    await plan()
    expect((await campaignSyncManager.syncAll()).status).toBe('succeeded')
    inMinutes(1)
    for (let i = 0; i < 5; i++) await db.campaigns.update('c', { name: `Edit ${i}` })
    inPortal(campaigns, 'c', { deleted: true })
    inMinutes(1)
    expect(await campaignSyncManager.syncAll()).toMatchObject({ status: 'succeeded', uploaded: 0, downloaded: 1 })
    expect(await db.campaigns.get('c')).toBeUndefined()
    expect(campaigns.get('c').deleted).toBe(true)
  })

  it('does not stop the others: also one that the cloud never had, or with the sync turned off', async () => {
    await plan()
    await plan({ id: 'local' })
    campaigns.delete('local')
    for (const id of ['c', 'local']) {
      sent = []
      await noDelay(createSendCampaignMessage((await hybridDataProvider.campaigns.update(id, { status: 'running' } as any))!, 10)).process()
      expect(sent).toEqual(contacts)
      expect((await db.campaigns.get(id))?.status).toBe('completed')
    }
    await plan({ id: 'off', status: 'running' })
    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any)
    offline = true
    sent = []
    await noDelay(createSendCampaignMessage((await db.campaigns.get('off'))!, 10)).process()
    expect(sent).toEqual(contacts)
  })
})

describe('a timed reply deleted in the portal', () => {
  const rule = (fields = {}) => hybridDataProvider.timeBasedReplies.create({
    id: 'r', name: 'Night', startTime: '18:00', endTime: '09:00', message: 'Closed', daysOfWeek: [1], enabled: true, ...fields,
  } as any)
  const sync = async () => expect((await timeBasedReplySyncManager.syncAll()).status).toBe('succeeded')

  it('leaves the device and is not uploaded again', async () => {
    await rule()
    await sync()
    inPortal(replies, 'r', { deleted: true })
    await sync()
    await sync()
    expect(await db.timeBasedReplies.get('r')).toBeUndefined()
    expect(replies.get('r').deleted).toBe(true)
  })

  it.each([1, 3])('comes back when the user edits it after %i changes in the portal', async changes => {
    await rule()
    await sync()
    for (let i = 1; i < changes; i++) inPortal(replies, 'r', { name: `Portal ${i}` })
    inPortal(replies, 'r', { deleted: true })
    await hybridDataProvider.timeBasedReplies.update('r', { message: 'Still needed' })
    expect(replies.get('r')).toMatchObject({ message: 'Still needed', deleted: false })
    await sync()
    expect(await db.timeBasedReplies.get('r')).toMatchObject({ message: 'Still needed' })
    expect(replies.get('r')).toMatchObject({ message: 'Still needed', deleted: false })
  })

  it('comes back with an edit made offline', async () => {
    await rule()
    await sync()
    inPortal(replies, 'r', { name: 'Portal' })
    inPortal(replies, 'r', { deleted: true })
    offline = true
    await hybridDataProvider.timeBasedReplies.update('r', { message: 'Still needed' })
    offline = false
    await sync()
    await syncQueue.processQueue()
    await vi.waitFor(() => expect(replies.get('r')).toMatchObject({ message: 'Still needed', deleted: false }))
    await sync()
    expect(await db.timeBasedReplies.get('r')).toMatchObject({ message: 'Still needed' })
  })

  it('does not stop new replies, and the device takes over the version of the cloud', async () => {
    await rule()
    inPortal(replies, 'r', { deleted: true })
    await rule({ id: 'n' })
    for (let i = 0; i < 4; i++) inPortal(replies, 'n', { name: `Portal ${i}` })
    await sync()
    expect(replies.get('n')).toMatchObject({ name: 'Portal 3', deleted: false })
    expect(await db.timeBasedReplies.get('n')).toMatchObject({ name: 'Portal 3', version: replies.get('n').version })
  })
})
