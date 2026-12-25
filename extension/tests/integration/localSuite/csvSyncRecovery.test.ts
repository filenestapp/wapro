import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbCampaign, CampaignContactRecord } from '../../../src/types/whatsapp'
import { createDatabase, type WAProDatabase } from '../../../src/utils/database/schema'
import { cannotResumeCsv, CSV_RECOVERY_BLOCKED } from '../../../src/services/csvCampaignRecovery'
import { createSendCampaignMessage } from '../../../src/services/sendCampaignMessage'
import ScheduledCampaignManager from '../../../src/services/scheduledCampaignManager'

const fixture = vi.hoisted(() => ({
  db: null as WAProDatabase | null, send: vi.fn(), admit: vi.fn(),
}))
vi.mock('../../../src/services/whatsapp', () => ({ default: { request: fixture.send } }))
vi.mock('../../../src/services/guestBulkGate', () => ({ admitBulkDispatch: fixture.admit }))
vi.mock('../../../src/services/authService', () => ({ authService: {
  isWaitingForNumber: () => false,
  getSessionGeneration: () => 1, isAuthenticated: () => false,
  getState: () => ({ lastPermissions: { operations: { 'bulk-message:send': true } } }),
} }))
vi.mock('../../../src/services/dataProvider', () => ({ getDataProvider: () => ({}) }))
vi.mock('../../../src/services/contactService', () => ({ contactService: {
  get: async (id: string) => ({ id, contactInfo: { name: 'Stale address book entry' } }),
  list: async () => [],
} }))
vi.mock('../../../src/utils/database', async original => ({ ...await original<object>(), getCurrentDatabase: () => fixture.db }))
vi.mock('../../../src/services/campaignService', () => {
  const get = (id: string) => fixture.db!.campaigns.get(id)
  const update = async (id: string, patch: Partial<DbCampaign>) => {
    await fixture.db!.campaigns.update(id, patch)
    return get(id)
  }
  const change = (id: string, change: (row: DbCampaign) => Partial<DbCampaign> | null) =>
    fixture.db!.transaction('rw', fixture.db!.campaigns, async () => {
      const patch = change((await get(id))!)
      return patch ? update(id, patch) : get(id)
    })
  return { campaignService: { get, update, updateCampaign: update, change } }
})

const phone = '12025550101@c.us'
const rows: CampaignContactRecord[] = [
  { contactId: phone, status: 'failed', error: 'unconfirmed', csvMessageType: 'random-text',
    messageContent: 'A {message}', placeholders: { message: 'First' } },
  { contactId: phone, status: 'pending', csvMessageType: 'random-text',
    messageContent: 'B {message}', placeholders: { message: 'Second' } },
]
const campaign: DbCampaign = {
  id: 'fixture', name: 'CSV Campaign Synthetic', status: 'paused', contactIds: [phone, phone],
  messageId: null, messageContent: '{message}', contactResults: rows,
}
const summary = rows.map(({ contactId, status, error }) => ({ contactId, status, error }))
const read = async () => (await fixture.db!.campaigns.get('fixture'))!
beforeEach(async () => {
  fixture.db = createDatabase(crypto.randomUUID())
  fixture.send.mockReset().mockResolvedValue({ messageSendResult: 'OK' })
  fixture.admit.mockReset()
  await fixture.db.campaigns.add(structuredClone(campaign))
})
afterEach(async () => { await fixture.db!.delete() })

describe('CSV recovery after a versioned server download', () => {
  it.each(['valid', 'conflict', 'metadata-only', 'explicit-time'])(
    'keeps sync metadata and advances the next local version for %s updates', async mode => {
      const db = fixture.db!
      const before = await read()
      const localTime = new Date(before.updatedAt!.getTime() + 10_000)
      const suppliedTime = new Date(localTime.getTime() - 2_000)
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(localTime)
        const patch: Partial<DbCampaign> = { version: 6, name: 'CSV Campaign Renamed', messageDelay: 42 }
        if (mode !== 'metadata-only') patch.contactResults = mode === 'conflict' ? [summary[0]] : summary
        if (mode === 'explicit-time') patch.updatedAt = suppliedTime
        await db.campaigns.update('fixture', patch)
        const saved = await read()
        expect(saved).toMatchObject({
          version: 6, name: patch.name, messageDelay: 42, contactResults: rows,
          updatedAt: mode === 'explicit-time' ? suppliedTime : localTime,
        })
        expect(cannotResumeCsv(saved)).toBe(mode === 'conflict')
        await db.campaigns.update('fixture', { status: 'cancelled' })
        expect(await read()).toMatchObject({ version: 7, status: 'cancelled' })
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('retains two distinct rows and only sends the pending variant', async () => {
    await fixture.db!.campaigns.update('fixture', { version: 3, contactResults: summary })
    const stored = await read()
    expect(stored.contactResults).toMatchObject(rows)
    const result = await createSendCampaignMessage(stored, 1, vi.fn()).resume()
    expect(fixture.send).toHaveBeenCalledTimes(1)
    expect(fixture.send).toHaveBeenCalledWith('SEND_MESSAGE', expect.objectContaining({ message: 'B Second' }))
    expect(result).toMatchObject({ status: 'completed', successCount: 1, failedCount: 1 })
  })

  it('restores interleaved repeated recipients when the server moves an entire group', async () => {
    const other = '12025550102@c.us'
    const middle = { ...rows[1], contactId: other, placeholders: { message: 'Middle' } }
    await fixture.db!.campaigns.add({
      ...campaign, id: 'grouped', contactIds: [phone, other, phone], contactResults: [rows[0], middle, rows[1]],
    })
    await fixture.db!.campaigns.update('grouped', {
      version: 5, contactResults: [{ contactId: other, status: 'success' }, ...summary],
    })
    const restored = await fixture.db!.campaigns.get('grouped')
    expect(restored).toMatchObject({
      status: 'paused', successCount: 1, failedCount: 1,
      contactResults: [rows[0], { ...middle, status: 'success' }, rows[1]],
    })
    expect(cannotResumeCsv(restored!)).toBe(false)
  })

  it('never downgrades terminal rows and adopts confirmed server progress', async () => {
    await fixture.db!.campaigns.update('fixture', { version: 3, contactResults: [
      { contactId: phone, status: 'pending' }, { contactId: phone, status: 'sent' },
    ] })
    expect(await read()).toMatchObject({
      contactResults: [{ status: 'failed', error: 'unconfirmed' }, { status: 'sent', messageContent: 'B {message}' }],
      successCount: 1, failedCount: 1,
    })
  })

  it.each([
    { contactIds: ['other', phone] },
    { contactResults: [summary[1]] },
    { messageContent: 'unrelated message' },
    { contactResults: [summary[0], { ...summary[1], contactId: 'other' }] },
    { contactResults: [summary[0], { ...summary[1], placeholders: { message: 'Changed' } }] },
  ])('blocks conflicting downloads without erasing the original rows: %o', async patch => {
    await fixture.db!.campaigns.update('fixture', { version: 4, ...patch })
    const stored = await read()
    expect(stored).toMatchObject({ status: 'paused', failureReason: CSV_RECOVERY_BLOCKED, contactResults: rows })
    expect(cannotResumeCsv(stored)).toBe(true)
    await createSendCampaignMessage(stored, 1, vi.fn()).resume()
    expect(fixture.send).not.toHaveBeenCalled()
  })

  it('does not dispatch or charge a downloaded CSV lacking original rows', async () => {
    const imported = { ...campaign, id: 'imported', status: 'scheduled' as const, contactResults: summary }
    await fixture.db!.campaigns.add(imported)
    await new ScheduledCampaignManager().processDueScheduledCampaigns([imported])
    expect(await fixture.db!.campaigns.get('imported')).toMatchObject({ status: 'paused', failureReason: CSV_RECOVERY_BLOCKED })
    expect(fixture.admit).not.toHaveBeenCalled()
    expect(fixture.send).not.toHaveBeenCalled()
  })

  it('leaves normal campaigns alone, including non-CSV result maps', () => {
    expect(cannotResumeCsv({ ...campaign, name: 'Normal', contactResults: summary })).toBe(false)
    expect(cannotResumeCsv({ ...campaign, contactResults: new Map() })).toBe(false)
  })
})
