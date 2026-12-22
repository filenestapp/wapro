import type { CampaignContactRecord, DbCampaign } from '../types/whatsapp'
import { authService } from './authService'

export interface DispatchSession {
  current(): boolean
  assertCurrent(): void
}

function captureSessionIdentity() {
  const signedIn = authService.isAuthenticated()
  const state = authService.getState()
  const user = state.userId
  const tenant = state.userAuth?.tenant?.id
  const sameAccount = (latest: ReturnType<typeof authService.getState>) =>
    authService.isAuthenticated() === signedIn &&
    latest.userId === user && latest.userAuth?.tenant?.id === tenant
  return { signedIn, state, sameAccount }
}

// A pending dispatch belongs to the session and workspace that admitted it.
// Never reuse an admission after an account switch or permission revocation.
// Bulk sends also pin the session generation because re-authentication resets
// guest/role admission checks.
export function captureBulkSession(): DispatchSession {
  const generation = authService.getSessionGeneration()
  const { signedIn, state, sameAccount } = captureSessionIdentity()
  const hadPermissions = Boolean(state.lastPermissions?.operations)
  const current = () => {
    const latest = authService.getState()
    const operations = latest.lastPermissions?.operations
    return authService.getSessionGeneration() === generation &&
      sameAccount(latest) &&
      (operations ? operations['bulk-message:send'] === true : !signedIn && !hadPermissions)
  }
  return {
    current,
    assertCurrent() {
      if (!current()) throw new Error('Bulk send stopped because the session or permissions changed')
    },
  }
}

// A Flow run belongs to the account and workspace that started it, without requiring
// bulk-message:send so roles with Flows keep sending as they do today.
// Unlike captureBulkSession, this intentionally omits session generation so startup
// bind, 401 re-authentication, and network recovery for the same account and workspace
// do not abort an in-flight Flow.
export function captureWorkflowSession(): DispatchSession {
  const { sameAccount } = captureSessionIdentity()
  const current = () => sameAccount(authService.getState())
  return {
    current,
    assertCurrent() {
      if (!current()) throw new Error('Workflow stopped because the session or workspace changed')
    },
  }
}

// The server flattens a map of contact -> ordered receipts. Group order is
// arbitrary, but the occurrence within each group identifies a repeated row.
function confirmedAttempt(
  expected: CampaignContactRecord[], index: number, reason: string, stored: DbCampaign | null,
) {
  const receipts = stored?.contactResults
  if (stored?.status !== 'running' || !Array.isArray(receipts) || receipts.length !== expected.length) return false

  const contact = expected[index].contactId
  const counts = new Map<string, number>()
  let occurrence = 0
  for (const [i, row] of expected.entries()) {
    counts.set(row.contactId, (counts.get(row.contactId) ?? 0) + 1)
    if (i < index && row.contactId === contact) occurrence++
  }

  let confirmed = false
  for (const receipt of receipts) {
    const remaining = counts.get(receipt?.contactId)
    if (!remaining) return false
    counts.set(receipt.contactId, remaining - 1)
    if (receipt.contactId === contact && occurrence-- === 0) {
      confirmed = receipt.status === 'failed' && receipt.error === reason
    }
  }
  return confirmed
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
  if (!confirmedAttempt(rows, index, reason, stored)) {
    throw new Error('Cannot confirm the CSV delivery checkpoint')
  }
}
