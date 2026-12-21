import type { CampaignContactRecord, DbCampaign } from '../types/whatsapp'
import { authService } from './authService'

// A pending dispatch belongs to the session and workspace that admitted it.
// Never reuse an admission after an account switch or permission revocation.
export function captureBulkSession() {
  const generation = authService.getSessionGeneration()
  const signedIn = authService.isAuthenticated()
  const state = authService.getState()
  const user = state.userId
  const tenant = state.userAuth?.tenant?.id
  const hadPermissions = Boolean(state.lastPermissions?.operations)
  const current = () => {
    const latest = authService.getState()
    const operations = latest.lastPermissions?.operations
    return authService.getSessionGeneration() === generation &&
      authService.isAuthenticated() === signedIn &&
      latest.userId === user && latest.userAuth?.tenant?.id === tenant &&
      (operations ? operations['bulk-message:send'] === true : !signedIn && !hadPermissions)
  }
  return {
    current,
    assertCurrent() {
      if (!current()) throw new Error('Bulk send stopped because the session or permissions changed')
    },
  }
}

// A successful transport call can outlive the original workspace. Persist a
// non-replayable row before handing it to the transport. Replace it with the
// actual result only while that session is current. Never mutate the live rows.
export async function checkpointCsvAttempt(
  rows: CampaignContactRecord[], index: number, reason: string,
  save: (checkpoint: CampaignContactRecord[]) => Promise<DbCampaign | null>,
) {
  const row = rows[index]
  if (!row?.contactId || row.status !== 'pending') throw new Error('Invalid CSV attempt')
  const checkpoint = rows.slice()
  checkpoint[index] = { ...row, status: 'failed', error: reason }
  const stored = await save(checkpoint)
  const saved = Array.isArray(stored?.contactResults) ? stored.contactResults[index] : null
  if (!stored || stored.status !== 'running' || saved?.contactId !== row.contactId ||
      saved.status !== 'failed' || saved.error !== reason) {
    throw new Error('Cannot confirm the CSV delivery checkpoint')
  }
}
