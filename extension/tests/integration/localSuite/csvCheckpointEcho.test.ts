import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '../../../src/services/apiClient'
import { remoteDataProvider } from '../../../src/services/dataProvider'
import { checkpointCsvAttempt } from '../../../src/services/bulkDispatchSession'
import type { CampaignContactRecord } from '../../../src/types/whatsapp'

const a = '12025550101@c.us'
const b = '12025550102@c.us'
const warning = 'Unconfirmed attempt'
const rows: CampaignContactRecord[] = [
  { contactId: a, status: 'failed', error: warning, messageContent: 'Earlier' },
  { contactId: b, status: 'pending', messageContent: 'Other' },
  { contactId: a, status: 'pending', messageContent: 'Current' },
]

// The Go response groups rows by contact, keeps order inside each group,
// and projects only the per-recipient receipts. Exercise the real provider.
function attempt(index: number, change = (grouped: CampaignContactRecord[]) => grouped) {
  const save = (checkpoint: CampaignContactRecord[]) => {
    const receipts = checkpoint.map(({ contactId, status, error }) => ({ contactId, status, error }))
    const grouped = index === 1
      ? [receipts[0], receipts[2], receipts[1]]
      : [receipts[1], receipts[0], receipts[2]]
    vi.spyOn(apiClient, 'request').mockResolvedValueOnce({
      code: 0, data: { id: 'fixture', status: 'running', contactIds: [a, b, a], contactResults: change(grouped) },
    })
    return remoteDataProvider.campaigns.update('fixture', { contactResults: checkpoint })
  }
  return checkpointCsvAttempt(rows, index, warning, save)
}

afterEach(() => vi.restoreAllMocks())

describe('CSV checkpoints through the remote campaign provider', () => {
  it('accepts a receipt moved by contact grouping without sorting the source', async () => {
    const original = structuredClone(rows)
    await expect(attempt(1)).resolves.toBeUndefined()
    expect(rows).toEqual(original)
  })

  it('recognizes the second occurrence even when its group moves', async () => {
    await expect(attempt(2, ([other, first, second]) => [first, second, other])).resolves.toBeUndefined()
  })

  it.each([
    ['pending instead of confirmed', { status: 'pending' as const }],
    ['wrong error', { error: 'different' }],
    ['another recipient', { contactId: b }],
  ] as const)('does not accept a previous failed row for the current occurrence: %s', async (_, mismatch) => {
    await expect(attempt(2, ([other, first, second]) => [first, { ...second, ...mismatch }, other]))
      .rejects.toThrow('Cannot confirm')
  })

  it('does not borrow the first failed receipt when the second occurrence is pending at another index', async () => {
    await expect(attempt(2, ([other, first, second]) => [other, first, { ...second, status: 'pending' }]))
      .rejects.toThrow('Cannot confirm')
  })

  it('rejects an echo missing an occurrence even if the remaining receipt has the same error', async () => {
    await expect(attempt(2, ([other, first]) => [other, first])).rejects.toThrow('Cannot confirm')
  })

  it('rejects null, cancelled and paused storage without transport', async () => {
    for (const status of [null, 'cancelled', 'paused'] as const) {
      await expect(checkpointCsvAttempt(rows, 1, warning, async checkpoint => status && ({
        id: 'fixture', name: 'Fixture', status, contactIds: [a, b, a], messageId: null, contactResults: checkpoint,
      }))).rejects.toThrow('Cannot confirm')
    }
  })
})
