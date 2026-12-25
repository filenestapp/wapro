import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useCsvOperations } from '../../src/pages/BulkMessage/hooks/useCsvOperations'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { cacheSubscriptionSnapshot } from '../../src/services/billingService'
import { captureBulkSession, isDispatching } from '../../src/services/bulkDispatchSession'
import { CampaignRun, isBeingSent, pauseInterrupted, RunEnded } from '../../src/services/campaignRun'
import { latestPausedCampaign } from '../../src/services/deletedCampaign'
import ScheduledCampaignManager from '../../src/services/scheduledCampaignManager'
import { remoteDataProvider } from '../../src/services/dataProviders/remoteProvider'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { syncQueue } from '../../src/services/dataProviders/syncQueue'
import { createSendCampaignMessage } from '../../src/services/sendCampaignMessage'
import whatsappService from '../../src/services/whatsapp'
import { convertContactIdToKey } from '../../src/utils/common'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

/** The code of a message that WhatsApp got without answering. */
const UNKNOWN = { status: 'failed', error: 'SEND_UNCONFIRMED' }
const contacts = ['12025550101@c.us', '12025550102@c.us', '12025550103@c.us']
type Answer = (contactId: string, type: string) => Promise<unknown>
const ok = { messageSendResult: 'OK' }
let sent: string[]
let answer: Answer
let generation: number
let databases = 0

const plan = (fields = {}) => hybridDataProvider.campaigns.create({
  id: 'c', name: 'Offer', status: 'running', contactIds: contacts, messageContent: 'Hello',
  contactResults: contacts.map(contactId => ({ contactId, status: 'pending' })), ...fields,
} as any)
const read = async () => (await db.campaigns.get('c'))!
const results = async () => (Object.values((await read()).contactResults!) as any[]).flat()
const statuses = async () => (await results()).map(({ status, error }) => error === UNKNOWN.error ? 'unknown' : status)
const sender = async (progress?: any, session?: any) =>
  Object.assign(createSendCampaignMessage(await read(), 10, progress, session), { makeDelay: async () => {} })
const timeout = () => Promise.reject(new Error('Request timeout'))
/** WhatsApp has got the message and does not answer yet. */
const hold = (contactId: string) => {
  const held = { answer: undefined as undefined | ((value?: unknown) => void), fail: undefined as undefined | ((error: Error) => void) }
  answer = async id => id !== contactId || held.answer ? ok
    : new Promise((resolve, reject) => { held.answer = value => resolve(value ?? ok); held.fail = reject })
  return { held, reached: () => vi.waitFor(() => expect(held.answer).toBeDefined()) }
}

beforeEach(async () => {
  sent = []
  answer = async () => ok
  generation = 1
  await initializeDatabase(`send-once-${databases++}`)
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any)
  await db.contacts.bulkAdd(contacts.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
  await syncQueue.clearQueue()
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({
    ...state, userId: 1, userAuth: { tenant: { id: 10 } }, lastPermissions: { operations: { 'bulk-message:send': true } },
  }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  vi.spyOn(authService, 'getSessionGeneration').mockImplementation(() => generation)
  vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any)
  vi.spyOn(whatsappService, 'request').mockImplementation((async (type: string, { contactId }: any) => {
    sent.push(contactId)
    return answer(contactId, type)
  }) as any)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
afterAll(() => closeAllDatabases())

describe('a campaign', () => {
  // The first test, because later ones leave runs behind that never end.
  it('counts as being sent until it ends', async () => {
    const during: boolean[] = []
    answer = async () => { during.push(isDispatching()); return ok }
    await plan()
    await (await sender()).process()
    expect(during).toEqual([true, true, true])
    expect(isDispatching()).toBe(false)
  })

  it('does not send a message again that WhatsApp did not answer', async () => {
    await plan()
    answer = id => id === contacts[1] ? timeout() : Promise.resolve(ok)
    const progress = vi.fn()
    expect(await (await sender(progress)).process()).toMatchObject({ status: 'completed', successCount: 2, failedCount: 1 })
    expect((await results())[1]).toMatchObject(UNKNOWN)
    expect(await statuses()).toEqual(['success', 'unknown', 'success'])
    expect(sent).toEqual(contacts)
  })

  it('goes on after the message during which the panel was closed', async () => {
    await plan()
    const { reached } = hold(contacts[1])
    void (await sender()).process()
    await reached()
    expect(await statuses()).toEqual(['success', 'unknown', 'pending'])
    // Nobody is told about a failure while the answer is still open.
    expect((await read()).failedCount).toBe(0)

    // The panel starts again: the run of the old one has gone, without an answer.
    await db.campaigns.update('c', { status: 'paused' })
    expect(await (await sender()).resume()).toMatchObject({ status: 'completed', successCount: 2, failedCount: 1 })
    expect(sent).toEqual(contacts)
  })

  it('that is paused during a message keeps its answer, and goes on with the next one', async () => {
    await plan()
    const { held, reached } = hold(contacts[0])
    const first = await sender()
    const running = first.process()
    await reached()
    await first.pause()
    // Resumed before the answer.
    const second = (await sender()).resume()
    await vi.waitFor(() => expect(sent).toHaveLength(3))
    held.answer!()
    expect((await running).status).not.toBe('running')
    await second
    expect(sent).toEqual(contacts)
    expect(await statuses()).toEqual(['success', 'success', 'success'])
    expect(await read()).toMatchObject({ status: 'completed', successCount: 3, failedCount: 0 })
  })

  it('that is still being sent is not paused when the page for bulk messages opens', async () => {
    await plan()
    const { held, reached } = hold(contacts[1])
    const running = (await sender()).process()
    await reached()
    expect(await pauseInterrupted('c')).toBeNull()
    expect((await read()).status).toBe('running')
    held.answer!()
    expect((await running).status).toBe('completed')
    expect(sent).toEqual(contacts)
  })

  it('that no panel sends any more is paused, and counts the message without an answer', async () => {
    await plan({ runId: 'closed', contactResults: [{ contactId: contacts[0], status: 'success' }, { contactId: contacts[1], ...UNKNOWN }, { contactId: contacts[2], status: 'pending' }] })
    expect(await pauseInterrupted('c')).toMatchObject({ status: 'paused', successCount: 1, failedCount: 1, runId: 'closed' })
    expect(await pauseInterrupted('c')).toBeNull()
  })

  it('that two senders have sends each message once', async () => {
    await plan()
    const [first, second] = [await sender(), await sender()]
    await Promise.all([first.process(), second.process()])
    expect([...sent].sort()).toEqual(contacts)
    expect(await read()).toMatchObject({ status: 'completed', successCount: 3, failedCount: 0 })
  })

  it('that is taken over during a message goes on in the newer run only', async () => {
    await plan()
    const { held, reached } = hold(contacts[0])
    const first = (await sender()).process()
    await reached()
    const second = (await sender()).process()
    await second
    held.fail!(new Error('Request timeout'))
    await first
    expect(sent).toEqual(contacts)
    expect(await statuses()).toEqual(['unknown', 'success', 'success'])
    expect((await read()).status).toBe('completed')
  })

  it('with a text and files counts and resumes each message', async () => {
    const file = (name: string) => ({ name, type: 'image/png', data: 'data:image/png;base64,AA==', caption: name })
    await plan({ messageMedia: [file('a'), file('b')], contactIds: contacts.slice(0, 2), contactResults: [] })
    const { reached } = hold(contacts[1])
    let files = 0
    const held = answer
    // The first file of the second contact.
    answer = (id, type) => id === contacts[1] && type === 'SEND_FILE_MESSAGE' && files++ === 0 ? held(id, type) : Promise.resolve(ok)
    void (await sender()).process()
    await reached()
    expect(await statuses()).toEqual(['success', 'success', 'success', 'success', 'unknown', 'pending'])
    await db.campaigns.update('c', { status: 'paused' })
    expect(await (await sender()).resume()).toMatchObject({ status: 'completed', successCount: 5, failedCount: 1 })
    expect(sent).toHaveLength(6)
  })

  it('is paused after three messages without an answer, and as failing when WhatsApp refuses', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `120255502${String(i).padStart(2, '0')}@c.us`)
    await db.contacts.bulkAdd(many.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
    const fields = { contactIds: many, contactResults: many.map(contactId => ({ contactId, status: 'pending' })) }
    await plan(fields)
    answer = timeout
    expect(await (await sender()).process()).toMatchObject({ status: 'paused', failedCount: 3, failureReason: 'WHATSAPP_NOT_ANSWERING' })
    expect(sent).toHaveLength(3)
    await db.campaigns.delete('c')
    await plan(fields)
    answer = () => Promise.reject(Object.assign(new Error('No such number'), { answered: true }))
    expect((await (await sender()).process()).status).toBe('paused')
    expect((await results())[0]).toMatchObject({ status: 'failed', error: 'No such number' })
  })

  it.each([
    ['three without an answer', 3, timeout, 3],
    ['four of ten that failed', 10, () => Promise.reject(Object.assign(new Error('No such number'), { answered: true })), 4],
  ])('is completed after %s when no message waits any more', async (_, count, fail, last) => {
    const many = Array.from({ length: count as number }, (_, i) => `120255${count}60${String(i).padStart(2, '0')}@c.us`)
    await db.contacts.bulkAdd(many.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
    await plan({ contactIds: many, contactResults: [] })
    answer = id => many.indexOf(id) >= many.length - (last as number) ? (fail as any)() : Promise.resolve(ok)
    expect(await (await sender()).process()).toMatchObject({ status: 'completed', failedCount: last })
  })

  it('counts only messages in a row that have no answer', async () => {
    const many = Array.from({ length: 5 }, (_, i) => `1202555030${i}@c.us`)
    await db.contacts.bulkAdd(many.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
    await plan({ contactIds: many, contactResults: [] })
    answer = id => id === many[2] ? Promise.resolve(ok) : timeout()
    expect(await (await sender()).process()).toMatchObject({ status: 'completed', successCount: 1, failedCount: 4 })
  })

  it('does not take a contact that is not sent to for an answer', async () => {
    const many = Array.from({ length: 5 }, (_, i) => `1202555040${i}@c.us`)
    await db.contacts.bulkAdd(many.map((id, i) => ({ id, contactInfo: { id, name: id, spam: i === 2 }, customData: {} })) as any)
    await plan({ contactIds: many, contactResults: [] })
    answer = timeout
    expect(await (await sender()).process()).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING' })
    expect(sent).toEqual([many[0], many[1], many[3]])
  })

  it('is paused without a connection, before a message is used up', async () => {
    await plan()
    const online = vi.spyOn(navigator, 'onLine', 'get')
    answer = async () => { online.mockReturnValue(false); return ok }
    expect(await (await sender()).process()).toMatchObject({ status: 'paused', failureReason: 'DEVICE_OFFLINE', successCount: 1, failedCount: 0 })
    expect(sent).toEqual(contacts.slice(0, 1))
    expect(await statuses()).toEqual(['success', 'pending', 'pending'])
  })

  it.each([
    ['the connection', () => vi.spyOn(navigator, 'onLine', 'get')],
    ['the answer', () => vi.spyOn(authService, 'isWaitingForNumber')],
  ])('that is scheduled waits for %s, and is sent once afterwards', async (missing, watch) => {
    await plan({ status: 'scheduled', scheduledAt: new Date(Date.now() - 1000), contactIds: contacts.slice(0, 1), contactResults: [] })
    const watched = watch().mockReturnValue(missing === 'the answer')
    await new ScheduledCampaignManager().checkScheduledCampaigns()
    expect((await read()).status).toBe('scheduled')
    expect(sent).toEqual([])
    watched.mockReturnValue(missing !== 'the answer')
    await new ScheduledCampaignManager().checkScheduledCampaigns()
    await new ScheduledCampaignManager().checkScheduledCampaigns()
    await vi.waitFor(async () => expect((await read()).status).toBe('completed'))
    expect(sent).toEqual(contacts.slice(0, 1))
  })

  it('that is scheduled is not sent if it is cancelled right before it is claimed', async () => {
    await plan({ status: 'scheduled', scheduledAt: new Date(Date.now() - 1000) })
    const { claim } = CampaignRun.prototype
    vi.spyOn(CampaignRun.prototype, 'claim').mockImplementation(async function (this: CampaignRun, change) {
      await db.campaigns.update('c', { status: 'cancelled' })
      return claim.call(this, change)
    })
    await new ScheduledCampaignManager().checkScheduledCampaigns()
    expect((await read()).status).toBe('cancelled')
    expect(sent).toEqual([])
  })

  it('that loses the connection after it was not answered needs only one more message to notice it again', async () => {
    const many = Array.from({ length: 6 }, (_, i) => `1202555050${i}@c.us`)
    await db.contacts.bulkAdd(many.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
    await plan({ status: 'paused', contactIds: many, contactResults: [] })
    await db.campaigns.update('c', { failureReason: 'WHATSAPP_NOT_ANSWERING' })
    const resume = async () => {
      const run = new CampaignRun('c')
      const claimed = await run.claim(row => row.status === 'paused' ? { resumedAt: new Date(), failureReason: '' } : null)
      return Object.assign(createSendCampaignMessage(claimed!, 10, undefined, undefined, run), { makeDelay: async () => {} }).process()
    }
    answer = timeout
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(await resume()).toMatchObject({ status: 'paused' })
    expect(sent).toEqual([])
    online.mockReturnValue(true)
    expect(await resume()).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING' })
    expect(sent).toEqual(many.slice(0, 1))
  })

  it.each(['cancelled', 'gone'])('tells the page when it is %s right before it is paused by itself', async end => {
    await plan()
    const change = CampaignRun.prototype.change
    vi.spyOn(CampaignRun.prototype, 'change').mockImplementation(async function (this: CampaignRun, patch) {
      if (end === 'gone') await db.campaigns.delete('c'); else await db.campaigns.update('c', { status: 'cancelled' })
      return change.call(this, patch)
    })
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const progress = vi.fn()
    const status = end === 'gone' ? 'failed' : 'cancelled'
    expect((await (await sender(progress)).process()).status).toBe(status)
    expect(progress.mock.calls.at(-1)?.[0].campaign.status).toBe(status)
  })

  it('that goes on while WhatsApp still does not answer is paused after one more message', async () => {
    const many = Array.from({ length: 6 }, (_, i) => `1202555030${i}@c.us`)
    await db.contacts.bulkAdd(many.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
    await plan({ status: 'paused', contactIds: many, contactResults: [] })
    await db.campaigns.update('c', { failureReason: 'WHATSAPP_NOT_ANSWERING' })
    const resume = async () => {
      const run = new CampaignRun('c')
      const claimed = await run.claim(row => row.status === 'paused' ? { resumedAt: new Date(), failureReason: '' } : null)
      return Object.assign(createSendCampaignMessage(claimed!, 10, undefined, undefined, run), { makeDelay: async () => {} }).process()
    }
    answer = timeout
    expect(await resume()).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING' })
    expect(sent).toEqual(many.slice(0, 1))
    // One answer, and it counts from the start again.
    answer = id => id === many[1] ? Promise.resolve(ok) : timeout()
    expect(await resume()).toMatchObject({ status: 'paused' })
    expect(sent).toEqual(many.slice(0, 5))
  })

  it('does not send the receipts to the cloud', async () => {
    await plan({ contactResults: contacts.map(contactId => ({ contactId, status: 'success', messageId: 'm1' })) })
    await db.messageIndex.put({ messageId: 'm1', campaignId: 'c', contactId: contacts[0], messageIndex: 0, timestamp: 1 } as any)
    const upload = vi.spyOn(hybridDataProvider as any, 'syncToRemote')
    const { version } = await read()
    await whatsappService.handleMessage(new MessageEvent('message', { data: { type: 'MSG_ACK_CHANGE_EVENT', payload: { ack: 3, chat: contacts[0], ids: ['m1'], sender: {} } }, source: window }))
    await vi.waitFor(async () => expect((await results())[0].ackStatus).toBe('read'))
    expect(upload.mock.calls.filter(([, , type]) => type === 'campaign')).toEqual([])
    expect((await read()).version).toBe(version)
  })

  it('keeps the answer of a message during which the user signs out, and sends nothing more', async () => {
    await plan()
    const { held, reached } = hold(contacts[0])
    const running = (await sender(undefined, captureBulkSession())).process()
    await reached()
    generation++
    held.answer!()
    await expect(running).rejects.toThrow()
    expect(sent).toEqual([contacts[0]])
    expect(await statuses()).toEqual(['success', 'pending', 'pending'])
  })

  it('sends nothing if the user signs out while the message is taken', async () => {
    await plan()
    const change = hybridDataProvider.campaigns.change
    let writes = 0
    vi.spyOn(hybridDataProvider.campaigns, 'change').mockImplementation(async (...args) => {
      const saved = await change(...args)
      if (++writes === 2) generation++
      return saved
    })
    await expect((await sender(undefined, captureBulkSession())).process()).rejects.toThrow()
    expect(sent).toEqual([])
    expect(await statuses()).toEqual(['pending', 'pending', 'pending'])
  })

  it('does not wait again for what it has sent when an older one comes from the cloud', async () => {
    const file = { name: 'a', type: 'image/png', data: 'data:image/png;base64,AA==', caption: 'a' }
    const key = convertContactIdToKey(contacts[0])
    await plan({ contactIds: contacts.slice(0, 1), messageMedia: [file], contactResults: { [key]: [
      { contactId: contacts[0], ...UNKNOWN }, { contactId: contacts[0], status: 'pending', mediaIndex: 0 },
    ] } })
    const { version } = await read()
    await db.campaigns.update('c', { version: version! + 5, contactResults: [
      { contactId: contacts[0], status: 'pending' }, { contactId: contacts[0], status: 'success' },
    ] } as any)
    expect(await results()).toMatchObject([UNKNOWN, { status: 'success', mediaIndex: 0 }])
  })
})

describe('the run of a campaign', () => {
  const slot = (contactId: string) => ({ key: convertContactIdToKey(contactId), index: 0 })
  const request = vi.fn(async (take: () => Promise<void>) => { await take(); return ok })
  /** The browser locks of all tabs. */
  const stubLocks = (held: string[] = []) => {
    vi.stubGlobal('navigator', { onLine: true, locks: {
      request: async (name: string, _options: unknown, hold: () => Promise<void>) => {
        held.push(name)
        await hold()
        held.splice(held.indexOf(name), 1)
      },
      query: async () => ({ held: held.map(name => ({ name })) }),
    } })
    return held
  }
  beforeEach(() => { request.mockClear() })

  it.each([
    ['text', 'Hello', []],
    ['list', JSON.stringify({ messageType: 'list', buttonText: 'Open', description: 'D', sections: [{ title: '', rows: [{ title: 'R' }] }] }), []],
    ['event', JSON.stringify({ messageType: 'event', name: 'N', description: 'D', startTime: '2030-01-01T10:00' }), []],
    ['file', '', [{ name: 'a', type: 'image/png', data: 'data:image/png;base64,AA==', caption: 'a' }]],
  ])('takes a %s in the database before WhatsApp gets it, and keeps the receipt', async (_, messageContent, messageMedia) => {
    await plan({ contactIds: contacts.slice(0, 1), contactResults: [], messageContent, messageMedia })
    const atRequest: unknown[] = []
    answer = async () => { atRequest.push(...await statuses()); return { ...ok, id: 'message' } }
    expect((await (await sender()).process()).status).toBe('completed')
    expect(atRequest).toEqual(['unknown'])
    expect((await results())[0]).toMatchObject({ status: 'success', messageId: 'message', ackStatus: 'sent' })
  })

  it('sends nothing once another run has the campaign, also a message that still waits', async () => {
    await plan()
    const [first, second] = [new CampaignRun('c'), new CampaignRun('c')]
    await first.start()
    await second.start()
    await expect(first.send(slot(contacts[2]), request)).rejects.toBeInstanceOf(RunEnded)
    expect(await statuses()).toEqual(['pending', 'pending', 'pending'])
    first.end()
    second.end()
  })

  it('takes only a campaign that still waits', async () => {
    await plan({ status: 'cancelled' })
    const run = new CampaignRun('c')
    const waits = (row: any) => row.status === 'paused' ? { resumedAt: new Date() } : null
    expect(await run.claim(waits)).toBeNull()
    expect(await read()).toMatchObject({ status: 'cancelled' })
    expect((await read()).runId).toBeUndefined()
    await expect(run.start()).rejects.toBeInstanceOf(RunEnded)
    run.end()
  })

  it('does not take the same message twice', async () => {
    await plan()
    const run = new CampaignRun('c')
    await run.start()
    expect((await run.send(slot(contacts[0]), request)).result).toBe('success')
    expect((await run.send(slot(contacts[0]), request)).result).toBe('taken')
    run.end()
  })

  it('sends each result to the cloud after the recipient, but never the mark of a message without an answer yet', async () => {
    await plan()
    const uploads: any[] = []
    vi.spyOn(hybridDataProvider as any, 'syncToRemote').mockImplementation(async (...args: any[]) => { uploads.push(structuredClone(args[4].payload)) })
    const seen: Array<{ uploads: number; version?: number; updatedAt?: Date }> = []
    answer = async () => {
      const { version, updatedAt } = await read()
      seen.push({ uploads: uploads.length, version, updatedAt })
      return ok
    }
    const { version, updatedAt } = await read()
    await (await sender()).process()
    expect(seen[0]).toEqual({ uploads: 0, version, updatedAt })
    expect(seen.map(item => item.uploads)).toEqual([0, 1, 2])
    const uploaded = uploads.map(({ contactResults }) => (Object.values(contactResults).flat() as any[]).map(entry => entry.status))
    expect(uploaded.slice(0, 2)).toEqual([['success', 'pending', 'pending'], ['success', 'success', 'pending']])
    expect(JSON.stringify(uploads)).not.toMatch(/SEND_UNCONFIRMED|runId/)
  })

  it('holds the lock before the campaign is running, and until the end, however it ends', async () => {
    const held = stubLocks()
    const create = hybridDataProvider.campaigns.create
    const atCreation: number[] = []
    vi.spyOn(hybridDataProvider.campaigns, 'create').mockImplementation(async payload => { atCreation.push(held.length); return create(payload) })
    const { run, campaign } = await CampaignRun.create({ name: 'Offer', contactIds: contacts, messageContent: 'Hello' })
    expect(atCreation).toEqual([1])
    expect(campaign).toMatchObject({ status: 'running', runId: expect.any(String) })
    expect(await pauseInterrupted(campaign.id!)).toBeNull()
    answer = async () => { generation++; return ok }
    const failing = Object.assign(createSendCampaignMessage(campaign, 10, undefined, captureBulkSession(), run), { makeDelay: async () => {} })
    await expect(failing.process()).rejects.toThrow()
    await vi.waitFor(() => expect(held).toEqual([]))
    expect(await pauseInterrupted(campaign.id!)).toMatchObject({ status: 'paused', successCount: 1 })
    await expect(new CampaignRun(campaign.id!).claim(() => null)).resolves.toBeNull()
    await vi.waitFor(() => expect(held).toEqual([]))
  })

  it('of another tab is not paused', async () => {
    await plan({ runId: 'other-tab' })
    const held = stubLocks([`wapro-campaign:${db.name}:c`])
    expect(await pauseInterrupted('c')).toBeNull()
    held.length = 0
    expect((await pauseInterrupted('c'))?.status).toBe('paused')
  })

  it('whose panel closes before the first message is found and paused', async () => {
    const { run, campaign } = await CampaignRun.create({ name: 'Offer', contactIds: contacts, messageContent: 'Hello' })
    run.end()
    expect((await pauseInterrupted(campaign.id!))?.status).toBe('paused')
  })

  it('that is paused right at the start stays paused', async () => {
    await plan()
    const first = await sender()
    const running = first.process()
    await first.pause()
    await running
    expect((await read()).status).toBe('paused')
    expect(sent).toEqual([])
  })

  it('of a scheduled campaign that cannot start ends as failed, not as running', async () => {
    await plan({ status: 'scheduled', scheduledAt: new Date(Date.now() - 1000), messageContent: '' })
    await new ScheduledCampaignManager().checkScheduledCampaigns()
    expect(await read()).toMatchObject({ status: 'failed', failureReason: 'Campaign has no sendable content' })
  })
})

describe('a campaign that two devices have', () => {
  const inCloud = async (fields = {}) => {
    cacheSubscriptionSnapshot({ tenantId: 10, planCode: 'pro', effectivePlanCode: 'pro', features: { cloud_sync: true }, pages: {} } as any)
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
    vi.spyOn(remoteDataProvider.campaigns, 'getInTime').mockResolvedValue({
      id: 'c', name: 'Offer', status: 'paused', contactIds: contacts, version: 3, resumedAt: new Date(2000),
      contactResults: contacts.map((contactId, i) => ({ contactId, status: i < 2 ? 'success' : 'pending' })), ...fields,
    } as any)
  }
  const old = { status: 'paused', version: 9, contactResults: Object.fromEntries(contacts.map(contactId =>
    [convertContactIdToKey(contactId), [{ contactId, status: 'pending' }]])) }

  it('is not paused by the one that does not send it, and its old results are not uploaded', async () => {
    await plan()
    const upload = vi.spyOn(hybridDataProvider as any, 'syncToRemote')
    expect(await pauseInterrupted('c')).toBeNull()
    expect((await read()).status).toBe('running')
    expect(upload).not.toHaveBeenCalled()
  })

  it('goes on with what the other one has not sent', async () => {
    const [first, , last] = contacts.map(convertContactIdToKey)
    await plan({ ...old, contactResults: { ...old.contactResults, [last]: [{ contactId: contacts[2], ...UNKNOWN }] } })
    // The same version, with other results.
    await inCloud({ version: 9, contactResults: contacts.map((contactId, i) => ({ contactId, status: i === 1 ? 'success' : 'pending' })) })
    expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', successCount: 1, failedCount: 1 }, isElsewhere: false })
    await (await sender()).resume()
    expect(sent).toEqual([contacts[0]])
    expect((await read()).contactResults).toMatchObject({ [first]: [{ status: 'success' }] })
  })

  it.each(['completed', 'cancelled'])('is not continued when it is %s on the other one', async status => {
    await plan(old)
    await inCloud({ status })
    expect((await latestPausedCampaign('c')).campaign?.status).toBe(status)
  })

  it('stays paused here while the other one sends it, so that it can be cancelled here', async () => {
    await plan({ ...old, runId: 'here' })
    await inCloud({ status: 'running' })
    expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', successCount: 2 }, isElsewhere: true })
    expect((await read()).runId).toBeUndefined()
    // The other one has paused it.
    await inCloud()
    expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused' }, isElsewhere: false })
  })

  it('is cancelled when the other one has cancelled it, also if this one was the last that sent it', async () => {
    await plan({ ...old, runId: 'here' })
    await db.campaigns.update('c', { resumedAt: new Date(2000) })
    await inCloud({ status: 'cancelled' })
    expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'cancelled' }, isElsewhere: false })
  })

  it('takes over that a message without an answer here has arrived', async () => {
    const [first, second] = contacts.map(convertContactIdToKey)
    await plan({ ...old, contactResults: { ...old.contactResults, [first]: [{ contactId: contacts[0], ...UNKNOWN }], [second]: [{ contactId: contacts[1], status: 'failed', error: 'No such number' }] } })
    await inCloud()
    await latestPausedCampaign('c')
    expect((await results()).map(({ status, error }) => error ?? status)).toEqual(['success', 'No such number', 'pending'])
  })

  it('takes over the same for the rows of a CSV file', async () => {
    const rows = (statuses: any[]) => statuses.map(status => ({ contactId: contacts[0], csvMessageType: 'text', placeholders: { message: 'A' }, ...status }))
    await plan({ status: 'paused', contactIds: Array(3).fill(contacts[0]), contactResults: rows([UNKNOWN, UNKNOWN, { status: 'pending' }]) })
    await inCloud({ contactResults: rows([{ status: 'success' }, { status: 'pending' }, { status: 'pending' }]) })
    expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { successCount: 1, failedCount: 1 } })
    expect(await statuses()).toEqual(['success', 'unknown', 'pending'])
  })

  describe('and whose own changes wait', () => {
    const wait = async (refused = false) => {
      await plan({ ...old, runId: 'here' })
      // This device resumed and paused it. The cloud has not got that, and still has the run before.
      await db.campaigns.update('c', { resumedAt: new Date(5000) })
      await inCloud({ status: 'running' })
      const payload = { status: 'paused', resumedAt: new Date(5000) } as const
      await syncQueue.addToQueue({ id: 'q', operationType: 'update', entityType: 'campaign', entityId: 'c', timestamp: 1, lastError: 'Offline', refused,
        operation: () => remoteDataProvider.campaigns.update('c', payload) }, { id: 'c', payload })
    }
    const update = () => vi.spyOn(remoteDataProvider.campaigns, 'update')

    it('sends them first, and then knows that it was the last one', async () => {
      await wait()
      update().mockImplementation(async (_id, payload: any) => { await inCloud(payload); return null })
      expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', runId: 'here' }, isElsewhere: false })
      expect(await db.syncQueue.count()).toBe(0)
    })

    it('asks again if they were sent during the question', async () => {
      await wait()
      const answers = [{ status: 'running', resumedAt: new Date(2000) }, { status: 'paused', resumedAt: new Date(5000) }]
      vi.mocked(remoteDataProvider.campaigns.getInTime).mockImplementation(async () => {
        await db.syncQueue.clear()
        return { id: 'c', contactIds: contacts, version: 3, contactResults: [], ...(answers.shift() ?? {}) } as any
      })
      expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', runId: 'here' }, isElsewhere: false })
    })

    it('sends also one that is saved during the question', async () => {
      await wait()
      const items = await db.syncQueue.toArray()
      await syncQueue.clearQueue()
      update().mockImplementation(async (_id, payload: any) => { await inCloud(payload); return null })
      const inCloudNow = await remoteDataProvider.campaigns.getInTime('c')
      vi.mocked(remoteDataProvider.campaigns.getInTime).mockImplementationOnce(async () => { await db.syncQueue.bulkAdd(items); return inCloudNow })
      expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', runId: 'here' }, isElsewhere: false })
    })

    it('waits when they cannot be sent', async () => {
      await wait()
      update().mockRejectedValue(new Error('Offline'))
      await expect(latestPausedCampaign('c')).rejects.toThrow('not reached the cloud')
      expect(await read()).toMatchObject({ status: 'paused', runId: 'here' })
    })

    it('does not undo with them that it was cancelled elsewhere', async () => {
      await wait()
      await inCloud({ status: 'cancelled' })
      const sending = update().mockResolvedValue(null)
      expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'cancelled' }, isElsewhere: false })
      await syncQueue.processQueue()
      expect(sending.mock.calls.at(-1)?.[1]).toMatchObject({ status: 'cancelled' })
      expect(await db.syncQueue.count()).toBe(0)
    })

    it('sends also those that another tab has saved', async () => {
      await wait()
      // This tab has read the queue before that.
      await (syncQueue as any).load()
      ;(syncQueue as any).queue = []
      update().mockImplementation(async (_id, payload: any) => { await inCloud(payload); return null })
      expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', runId: 'here' }, isElsewhere: false })
    })

    it('does not wait for one that the cloud has refused, and knows that the run in the cloud is an older one', async () => {
      await wait(true)
      const sending = update().mockResolvedValue(null)
      expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', runId: 'here' }, isElsewhere: false })
      expect(sending).not.toHaveBeenCalled()
      // A newer run is one of another device.
      await inCloud({ status: 'running', resumedAt: new Date(9000) })
      expect(await latestPausedCampaign('c')).toMatchObject({ isElsewhere: true })
    })

    it('does not compare the times if nothing was refused', async () => {
      await plan({ ...old, runId: 'here' })
      await db.campaigns.update('c', { resumedAt: new Date(5000) })
      await inCloud({ status: 'running' })
      expect(await latestPausedCampaign('c')).toMatchObject({ isElsewhere: true })
    })

    it('goes on without them if the cloud never had the campaign, but not if it was deleted there', async () => {
      await wait()
      vi.mocked(remoteDataProvider.campaigns.getInTime).mockResolvedValue(null)
      const sending = update().mockRejectedValue(new Error('Offline'))
      const isDeleted = vi.spyOn(remoteDataProvider.campaigns, 'isDeleted').mockResolvedValue(false)
      expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', runId: 'here' }, isElsewhere: false })
      expect(sending).not.toHaveBeenCalled()
      isDeleted.mockRejectedValueOnce(new Error('No answer in time'))
      await expect(latestPausedCampaign('c')).rejects.toThrow('No answer')
      isDeleted.mockResolvedValue(true)
      expect(await latestPausedCampaign('c')).toEqual({ campaign: null, isElsewhere: false })
      expect(await db.campaigns.count()).toBe(0)
    })
  })

  it('waits when the cloud does not answer', async () => {
    await plan(old)
    await inCloud()
    vi.mocked(remoteDataProvider.campaigns.getInTime).mockRejectedValue(new Error('No answer in time'))
    await expect(latestPausedCampaign('c')).rejects.toThrow()
    expect((await read()).status).toBe('paused')
  })

  it('keeps what this device knows if it was the last one that sent it', async () => {
    await plan({ ...old, runId: 'here' })
    await db.campaigns.update('c', { resumedAt: new Date(2000) })
    // The pause did not reach the cloud yet.
    await inCloud({ status: 'running' })
    expect(await latestPausedCampaign('c')).toMatchObject({ campaign: { status: 'paused', runId: 'here' }, isElsewhere: false })
  })

  it.each(['paused', 'completed'])('still belongs to this one after its run has %s', async end => {
    await plan()
    const first = await sender()
    if (end === 'paused') answer = async () => { void first.pause(); await vi.waitFor(async () => expect((await read()).status).toBe('paused')); return ok }
    expect((await first.process()).status).toBe(end)
    expect((await read()).runId).toEqual(expect.any(String))
  })

  it('is no longer this one\'s after the other one has continued it', async () => {
    await plan({ runId: 'here' })
    const { version } = await read()
    // The own changes come back from the cloud.
    await db.campaigns.update('c', { version: version! + 1, status: 'running' })
    expect((await read()).runId).toBe('here')
    await db.campaigns.update('c', { version: version! + 2, status: 'running', resumedAt: new Date(2000) })
    expect((await read()).runId).toBeUndefined()
    expect(await pauseInterrupted('c')).toBeNull()
  })
})

describe('a campaign from a CSV file', () => {
  it('goes on after a row without an answer, and does not send it again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 500 })
    try {
      const send = vi.fn(async (contact: any, _message: string, ...rest: any[]) => {
        await rest.at(-1)?.()
        sent.push(contact.customData.placeholders.message)
        if (sent.length === 1) throw new Error('Request timeout')
        return ok
      })
      const hook = renderHook(() => useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal', vi.fn(), vi.fn(), vi.fn(),
        (key: string) => key, send, null, { messageContent: '{message}' }))
      const file = new File(['phone,message\n12025550101,One\n12025550101,Two'], 'a.csv', { type: 'text/csv' })
      act(() => hook.result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
      await waitFor(() => expect(hook.result.current.showCsvConfirm).toBe(true))
      await act(() => hook.result.current.confirmCsvSend())
      const [campaign] = await db.campaigns.toArray()
      expect(campaign).toMatchObject({ status: 'completed', successCount: 1, failedCount: 1 })
      expect(campaign.contactResults).toMatchObject([UNKNOWN, { status: 'success' }])
      await db.campaigns.update(campaign.id!, { status: 'paused' })
      await createSendCampaignMessage((await db.campaigns.get(campaign.id!))!, 10).resume()
      expect(sent).toEqual(['One', 'Two'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('that goes on without a connection is paused before a row is used up', async () => {
    const row = { contactId: contacts[0], csvMessageType: 'text', placeholders: { message: 'A' }, status: 'pending' }
    await plan({ contactIds: [contacts[0], contacts[0]], contactResults: [row, row] })
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(await (await sender()).process()).toMatchObject({ status: 'paused', failureReason: 'DEVICE_OFFLINE', failedCount: 0 })
    expect(sent).toEqual([])
    expect(await statuses()).toEqual(['pending', 'pending'])
  })

  it('is paused after three rows without an answer, and the page says why', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 500 })
    try {
      const alert = vi.fn()
      const send = vi.fn(async (_contact: any, ...rest: any[]) => { await rest.at(-1)?.(); throw new Error('Request timeout') })
      const hook = renderHook(() => useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal', alert, vi.fn(), vi.fn(),
        (key: string) => key, send, null, { messageContent: '{message}' }))
      const file = new File(['phone,message' + '\n12025550101,A'.repeat(5)], 'a.csv', { type: 'text/csv' })
      act(() => hook.result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
      await waitFor(() => expect(hook.result.current.showCsvConfirm).toBe(true))
      await act(() => hook.result.current.confirmCsvSend())
      expect(send).toHaveBeenCalledTimes(3)
      expect((await db.campaigns.toArray())[0]).toMatchObject({ status: 'paused', failedCount: 3, failureReason: 'WHATSAPP_NOT_ANSWERING' })
      expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'campaignNoAnswer' }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends each result to the cloud, and is not announced as being sent any more when it is over', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 500 })
    try {
      const uploads: any[] = []
      vi.spyOn(hybridDataProvider as any, 'syncToRemote').mockImplementation(async (...args: any[]) => { if (args[1] === 'update') uploads.push(structuredClone(args[4].payload)) })
      const seen: number[] = []
      const send = vi.fn(async (_contact: any, ...rest: any[]) => { await rest.at(-1)?.(); seen.push(uploads.length); return ok })
      const hook = renderHook(() => useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal', vi.fn(), vi.fn(), vi.fn(),
        (key: string) => key, send, null, { messageContent: '{message}' }))
      const file = new File(['phone,message' + '\n12025550101,A'.repeat(3)], 'a.csv', { type: 'text/csv' })
      act(() => hook.result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
      await waitFor(() => expect(hook.result.current.showCsvConfirm).toBe(true))
      await act(() => hook.result.current.confirmCsvSend())
      expect(seen).toEqual([0, 1, 2])
      expect(uploads.map(({ successCount }) => successCount)).toEqual([1, 2, 3, 3])
      expect(await isBeingSent((await db.campaigns.toArray())[0].id!)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([['is paused without a connection', false, 'DEVICE_OFFLINE'], ['warns that a message may have arrived', true, undefined]])('%s', async (_, isOnline, failureReason) => {
    const alert = vi.fn()
    const send = vi.fn(async (_contact: any, ...rest: any[]) => { await rest.at(-1)?.(); throw new Error('Request timeout') })
    const hook = renderHook(() => useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal', alert, vi.fn(), vi.fn(),
      (key: string, values?: any) => key + (values ? JSON.stringify(values) : ''), send, null, { messageContent: '{message}' }))
    const file = new File(['phone,message\n12025550101,A'], 'a.csv', { type: 'text/csv' })
    act(() => hook.result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
    await waitFor(() => expect(hook.result.current.showCsvConfirm).toBe(true))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(isOnline)
    await act(() => hook.result.current.confirmCsvSend())
    expect((await db.campaigns.toArray())[0]).toMatchObject({ status: isOnline ? 'completed' : 'paused', failedCount: isOnline ? 1 : 0 })
    expect((await db.campaigns.toArray())[0].failureReason || undefined).toBe(failureReason)
    expect(send).toHaveBeenCalledTimes(isOnline ? 1 : 0)
    expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'warning',
      message: isOnline ? 'csvSendResult{"total":1,"success":0,"failed":0} campaignUnconfirmed{"count":1}' : 'campaignOffline' }))
  })

  it('that another panel stops says so', async () => {
    const alert = vi.fn()
    const send = vi.fn(async (_contact: any, ...rest: any[]) => {
      await rest.at(-1)?.()
      await db.campaigns.toCollection().modify({ status: 'paused' })
      return ok
    })
    const hook = renderHook(() => useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal', alert, vi.fn(), vi.fn(),
      (key: string) => key, send, null, { messageContent: '{message}' }))
    const file = new File(['phone,message\n12025550101,A'], 'a.csv', { type: 'text/csv' })
    act(() => hook.result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
    await waitFor(() => expect(hook.result.current.showCsvConfirm).toBe(true))
    await act(() => hook.result.current.confirmCsvSend())
    expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'csvSendStopped' }))
  })
})
