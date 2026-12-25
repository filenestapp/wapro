import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCsvOperations } from '../../../src/pages/BulkMessage/hooks/useCsvOperations'
import { createSendCampaignMessage } from '../../../src/services/sendCampaignMessage'
import { captureBulkSession } from '../../../src/services/bulkDispatchSession'
import { admitBulkDispatch } from '../../../src/services/guestBulkGate'
import { replacePlaceholders } from '../../../src/utils/functions'

const fixture = vi.hoisted(() => ({
  generation: 1, authenticated: true, allowed: true, snapshot: null as any,
  contacts: new Map<string, any>(), deliveries: [] as string[],
  create: vi.fn(), update: vi.fn(),
}))
vi.mock('../../../src/services/authService', () => ({ authService: {
  getSessionGeneration: () => fixture.generation,
  isAuthenticated: () => fixture.authenticated,
  generateUniqueId: () => 'campaign',
  getState: () => ({ lastPermissions: { operations: { 'bulk-message:send': fixture.allowed } } }),
} }))
vi.mock('../../../src/services/contactService', () => ({ contactService: {
  get: async (id: string) => fixture.contacts.get(id),
  list: async () => [...fixture.contacts.values()],
} }))
vi.mock('../../../src/utils/database', async original => ({ ...await original<object>(), getCurrentDatabase: () => ({ name: 'test' }) }))
vi.mock('../../../src/services/campaignService', async () => ({ campaignService: {
  change: (await import('../../helpers/campaignChange')).changeWith(() => fixture.snapshot, (id, patch) => fixture.update(id, patch)),
  create: fixture.create,
  updateCampaign: fixture.update,
  get: async () => fixture.snapshot,
} }))
vi.mock('../../../src/services/whatsapp', () => ({ default: {
  request: async (type: string, args: { message: string; caption?: string; file?: { data: string } }) => {
    if (type === 'SEND_FILE_MESSAGE' && args.file?.data) {
      fixture.deliveries.push('file:' + args.caption)
      return { messageSendResult: 'OK' }
    }
    if (type !== 'SEND_MESSAGE') throw new Error('Unexpected transport method')
    fixture.deliveries.push(args.message)
    return { messageSendResult: 'OK' }
  },
} }))
vi.mock('../../../src/services/messageIndexService', () => ({ default: { addEntry: vi.fn() } }))

const id = '12025550101@c.us'
const csv = 'phone,name,message\n12025550101,Ana,"First, with comma"\n12025550101,Ben,Second'
const saved = () => ({ id, contactInfo: { id, name: 'Stored' }, customData: { placeholders: { message: 'stale' } } })
const admit = (recipientCount: number) => admitBulkDispatch({ tier: fixture.authenticated ? null : 'guest', recipientCount })

async function upload(text = csv, config: any = { messageContent: '{name}: {message}' }) {
  const alerts: any[] = []
  const send = vi.fn(async (contact: any, template: string, ...rest: any[]) => {
    await rest.at(-1)()
    fixture.deliveries.push(replacePlaceholders(template, contact))
    return { messageSendResult: 'OK' }
  })
  const hook = renderHook(() => useCsvOperations(
    [...fixture.contacts.values()], [], new Set(), vi.fn(), vi.fn(), 'personal',
    (alert: any) => alerts.push(alert), vi.fn(), vi.fn(), (key: string, params: any) => params || key,
    send, null, config,
  ))
  const file = new File([text], 'local.csv', { type: 'text/csv' })
  act(() => hook.result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
  await waitFor(() => expect(hook.result.current.showCsvConfirm).toBe(true))
  return { ...hook, alerts, send }
}

beforeEach(() => {
  fixture.generation = 1
  fixture.authenticated = true
  fixture.allowed = true
  fixture.contacts.clear()
  fixture.contacts.set(id, saved())
  fixture.deliveries = []
  fixture.snapshot = null
  fixture.create.mockReset().mockImplementation(async data => {
    fixture.snapshot = structuredClone({ ...data, id: 'campaign' })
    return structuredClone(fixture.snapshot)
  })
  fixture.update.mockReset().mockImplementation(async (_, data) => {
    fixture.snapshot = structuredClone({ ...fixture.snapshot, ...data })
    return structuredClone(fixture.snapshot)
  })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('local account, contacts and bulk acceptance', () => {
  it('preserves two rows for one phone through the CSV hook and shows accurate totals', async () => {
    const { result, alerts } = await upload()
    vi.useFakeTimers()
    await act(async () => {
      const task = result.current.confirmCsvSend(admit)
      await vi.runAllTimersAsync()
      await task
    })
    expect(fixture.deliveries).toEqual(['Ana: First, with comma', 'Ben: Second'])
    expect(fixture.contacts.get(id)).toEqual(saved())
    expect(alerts.at(-1)?.message).toMatchObject({ success: 2, failed: 0, total: 2 })
  })

  it('does not resend the first row or use stale contact data after a pause', async () => {
    const { result } = await upload()
    const save = fixture.create.getMockImplementation()!
    let original: any
    fixture.create.mockImplementationOnce(async data => {
      original = structuredClone(data)
      return save(data)
    })
    vi.useFakeTimers()
    await act(async () => {
      const task = result.current.confirmCsvSend(admit)
      await vi.runAllTimersAsync()
      await task
    })
    fixture.deliveries = []
    original.contactResults[0].status = 'success'
    fixture.snapshot = { ...original, id: 'resume', status: 'paused', successCount: 1 }
    const sender = createSendCampaignMessage(fixture.snapshot, 10, vi.fn())
    const replay = sender.resume()
    await vi.runAllTimersAsync()
    const final = await replay
    expect(fixture.deliveries).toEqual(['Ben: Second'])
    expect(final.successCount).toBe(2)
  })

  it('reports missing permission before admission or any dispatch', async () => {
    const { result, alerts } = await upload()
    fixture.allowed = false
    const charge = vi.fn(admit)
    await act(() => result.current.confirmCsvSend(charge))
    expect(alerts.at(-1)?.message).toBe('noPermissionTitle')
    expect(charge).not.toHaveBeenCalled()
    expect(fixture.create).not.toHaveBeenCalled()
  })

  it('refuses a blocked CSV recipient before reaching the delivery boundary', async () => {
    fixture.contacts.get(id).contactInfo.isContactBlocked = true
    const { result } = await upload('phone,message\n12025550101,Restricted')
    await act(() => result.current.confirmCsvSend(admit))
    expect(fixture.deliveries).toEqual([])
  })

  it('does not dispatch against another session if sign-out occurs during persistence', async () => {
    const { result } = await upload('phone,message\n12025550101,Private')
    const save = fixture.create.getMockImplementation()!
    fixture.create.mockImplementationOnce(async data => {
      fixture.authenticated = false
      fixture.generation++
      return save(data)
    })
    await act(() => result.current.confirmCsvSend(admit))
    expect(fixture.deliveries).toEqual([])
  })

  it('keeps a guest CSV recoverable if the sign-in prompt is dismissed', async () => {
    fixture.authenticated = false
    const { result } = await upload('phone,message\n' + '12025550101,Pending\n'.repeat(11))
    await act(() => result.current.confirmCsvSend(admit))
    act(() => { window.dispatchEvent(new Event('auth:dialog-dismissed')) })
    expect(result.current.csvData).toHaveLength(11)
    expect(result.current.showCsvConfirm).toBe(true)
    expect(fixture.create).not.toHaveBeenCalled()
    expect(fixture.deliveries).toEqual([])
  })

  it('admits a double click only once before React renders the sending state', async () => {
    const { result } = await upload('phone,name,message\n12025550101,Ana,One')
    const check = vi.fn(admit)
    await act(async () => {
      await Promise.all([result.current.confirmCsvSend(check), result.current.confirmCsvSend(check)])
    })
    expect(check).toHaveBeenCalledTimes(1)
    expect(fixture.deliveries).toEqual(['Ana: One'])
  })

  it('stops before transport if checkpoint persistence fails or access changes during it', async () => {
    const { result } = await upload()
    fixture.update.mockResolvedValueOnce(null)
    await act(() => result.current.confirmCsvSend(admit))
    expect(fixture.deliveries).toEqual([])
    const save = fixture.update.getMockImplementation()!
    // The first write starts the run, the second one takes the message.
    for (const write of [1, 2]) {
      const { result } = await upload()
      fixture.allowed = true
      let writes = 0
      fixture.update.mockImplementation(async (...args) => {
        const saved = await save(...args)
        if (++writes === write) fixture.allowed = false
        return saved
      })
      await act(() => result.current.confirmCsvSend(admit))
      expect(fixture.deliveries).toEqual([])
      expect(writes).toBeGreaterThanOrEqual(write)
      expect(fixture.snapshot.contactResults[0].status).toBe('pending')
    }
  })

  it('never replays an unconfirmed row after a session change during delivery', async () => {
    const { result, send } = await upload()
    send.mockImplementationOnce(async (...args) => {
      await args.at(-1)()
      fixture.deliveries.push('First')
      fixture.generation++
      throw new Error('Request timeout')
    })
    await act(() => result.current.confirmCsvSend(admit))
    expect(fixture.snapshot.contactResults[0]).toMatchObject({ status: 'failed', error: 'SEND_UNCONFIRMED' })
    expect(fixture.snapshot.contactResults[1].status).toBe('pending')
    fixture.snapshot.status = 'paused'
    const sender = createSendCampaignMessage(structuredClone(fixture.snapshot), 10, vi.fn(), captureBulkSession())
    const final = await sender.resume()
    expect(fixture.deliveries).toEqual(['First', 'Ben: Second'])
    expect(final).toMatchObject({ successCount: 1, failedCount: 1 })
  })

  it('checkpoints a resumed row before a second interruption', async () => {
    fixture.snapshot = {
      id: 'retry', status: 'paused', contactIds: [id], messageContent: 'Attempt',
      contactResults: [{ contactId: id, status: 'pending', placeholders: {} }],
    }
    const sender = createSendCampaignMessage(structuredClone(fixture.snapshot), 10, vi.fn(), captureBulkSession())
    vi.spyOn(sender, 'sendWhatsAppMessage').mockImplementationOnce(async (...args) => {
      await args[5]!()
      fixture.generation++
      throw new Error('Request timeout')
    })
    await expect(sender.resume()).rejects.toThrow()
    expect(fixture.snapshot.contactResults[0].status).toBe('failed')
    fixture.snapshot.status = 'paused'
    await createSendCampaignMessage(structuredClone(fixture.snapshot), 10, vi.fn(), captureBulkSession()).resume()
    expect(fixture.deliveries).toEqual([])
  })

  it('keeps legacy attachments with their caption and refuses unreadable media', async () => {
    for (const data of ['data:image/png;base64,AA==', '']) {
      fixture.snapshot = {
        id: 'media', status: 'paused', contactIds: [id], messageContent: '{message}', messageMedia: [{ data }],
        contactResults: [{ contactId: id, status: 'pending', placeholders: { message: 'Caption' } }],
      }
      const final = await createSendCampaignMessage(fixture.snapshot, 10, vi.fn(), captureBulkSession()).resume()
      expect(final.failedCount).toBe(data ? 0 : 1)
    }
    expect(fixture.deliveries).toEqual(['file:Caption'])
  })

  it('does not continue to the next row after a role is revoked', async () => {
    const { result } = await upload()
    const update = fixture.update.getMockImplementation()!
    fixture.update.mockImplementation(async (...args) => {
      const saved = await update(...args)
      if (saved.contactResults[0].status === 'success') fixture.allowed = false
      return saved
    })
    vi.useFakeTimers()
    await act(async () => {
      const task = result.current.confirmCsvSend(admit)
      await vi.runAllTimersAsync()
      await task
    })
    expect(fixture.deliveries).toEqual(['Ana: First, with comma'])
    expect(fixture.snapshot.contactResults[1].status).toBe('pending')
  })

  it('replays the precise selected random text for duplicate phone rows after storage', async () => {
    const { result } = await upload(csv, { randomTexts: ['A/{message}', 'B/{message}'] })
    const save = fixture.create.getMockImplementation()!
    let initial: any
    fixture.create.mockImplementationOnce(async data => {
      initial = JSON.parse(JSON.stringify(data))
      return save(data)
    })
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.99).mockReturnValue(0)
    await act(async () => {
      const task = result.current.confirmCsvSend(admit)
      await vi.runAllTimersAsync()
      await task
    })
    expect(fixture.deliveries).toEqual(['A/First, with comma', 'B/Second'])
    fixture.deliveries = []
    initial.contactResults[0].status = 'success'
    fixture.snapshot = { ...initial, id: 'retry', status: 'paused', successCount: 1 }
    await createSendCampaignMessage(fixture.snapshot, 10, vi.fn(), captureBulkSession()).resume()
    expect(fixture.deliveries).toEqual(['B/Second'])
  })

  it('refuses mismatched row identities and preserves the blocked contact on resume', async () => {
    const campaign = {
      id: 'bad', status: 'paused', contactIds: [id], messageContent: '{message}',
      contactResults: [{ contactId: '12025550103@c.us', status: 'pending', placeholders: { message: 'Private' } }],
    }
    fixture.snapshot = campaign
    const result = await createSendCampaignMessage(fixture.snapshot, 10, vi.fn()).resume()
    expect(result.status).toBe('failed')
    fixture.contacts.get(id).contactInfo.spam = true
    campaign.contactResults[0].contactId = id
    fixture.snapshot = { ...campaign, id: 'blocked' }
    await createSendCampaignMessage(fixture.snapshot, 10, vi.fn()).resume()
    expect(fixture.deliveries).toEqual([])
  })

  it('revalidates session generation after reading contacts in a standard campaign', async () => {
    const { contactService } = await import('../../../src/services/contactService')
    vi.spyOn(contactService, 'get').mockImplementationOnce(async () => {
      fixture.generation++
      return saved() as any
    })
    fixture.snapshot = {
      id: 'normal', status: 'running', contactIds: [id], messageContent: 'One',
      contactResults: [{ contactId: id, status: 'pending' }],
    }
    await expect(createSendCampaignMessage(fixture.snapshot, 10, vi.fn(), captureBulkSession()).process()).rejects.toThrow()
    expect(fixture.deliveries).toEqual([])
    expect(Object.values(fixture.snapshot.contactResults).flat()).toMatchObject([{ status: 'pending' }])
  })
})
