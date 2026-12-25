import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDatabase, type WAProDatabase } from '../../../src/utils/database/schema'
import ScheduledCampaignManager from '../../../src/services/scheduledCampaignManager'

const fixture = vi.hoisted(() => ({
  generation: 0, current: null as WAProDatabase | null, send: vi.fn(), change: vi.fn(),
}))
vi.mock('../../../src/services/dataProvider', () => {
  const localDataProvider = {}
  return { getDataProvider: () => localDataProvider, localDataProvider, hybridDataProvider: {} }
})
vi.mock('../../../src/utils/database', () => ({ getCurrentDatabase: () => fixture.current }))
vi.mock('../../../src/services/authService', () => ({ authService: {
  isWaitingForNumber: () => false,
  getSessionGeneration: () => fixture.generation,
  isAuthenticated: () => true,
  getState: () => ({ lastPermissions: { operations: { 'bulk-message:send': true } } }),
} }))
vi.mock('../../../src/services/sendCampaignMessage', () => ({
  createSendCampaignMessage: () => ({ process: fixture.send }),
}))
vi.mock('../../../src/services/deletedCampaign', () => ({ removeIfDeletedInCloud: async () => false }))
vi.mock('../../../src/services/campaignService', () => ({ campaignService: {
  get: (id: string) => fixture.current!.campaigns.get(id),
  change: fixture.change,
} }))

let original: WAProDatabase
let other: WAProDatabase
const campaign = { id: 'shared', name: 'Synthetic', status: 'scheduled' as const, contactIds: ['a'], messageId: null }
beforeEach(async () => {
  original = createDatabase(crypto.randomUUID())
  other = createDatabase(crypto.randomUUID())
  fixture.current = original
  await original.campaigns.add(campaign)
  await other.campaigns.add({ ...campaign, status: 'running' })
  fixture.change.mockReset()
  fixture.send.mockReset()
})
afterEach(async () => {
  await original.delete()
  await other.delete()
})

it.each(['running', 'cancelled', 'reclaimed'])('recovers only its own stale scheduled claim (%s)', async state => {
  fixture.change.mockImplementationOnce(async (id, change) => {
    const running = { ...campaign, ...change(campaign) }
    await original.campaigns.put(running)
    fixture.generation++
    fixture.current = other
    if (state === 'cancelled') await original.campaigns.update(id, { status: 'cancelled' })
    if (state === 'reclaimed') await original.campaigns.update(id, { resumedAt: new Date(1) })
    return running
  })
  await new ScheduledCampaignManager().processDueScheduledCampaigns([campaign])
  expect(fixture.send).not.toHaveBeenCalled()
  expect(fixture.change).toHaveBeenCalledTimes(1)
  expect((await other.campaigns.get('shared'))?.status).toBe('running')
  expect((await original.campaigns.get('shared'))?.status).toBe(
    state === 'reclaimed' ? 'running' : state === 'cancelled' ? 'cancelled' : 'paused')
})
