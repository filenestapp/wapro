import { mayWorkLocally } from './access'
import { authService } from './authService'

export interface DispatchSession {
  current(): boolean
  assertCurrent(): void
}

// What this panel sends at the moment: campaigns, Flows and to-dos.
let running = 0

/** Marks the start of something that connecting the account to the number would interrupt. Call the result at its end. */
export function beginDispatch(): () => void {
  let ended = false
  running += 1
  return () => {
    if (!ended) running -= 1
    ended = true
  }
}

export const isDispatching = (): boolean => running > 0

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
    return mayWorkLocally() && authService.getSessionGeneration() === generation &&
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
  const current = () => mayWorkLocally() && sameAccount(authService.getState())
  return {
    current,
    assertCurrent() {
      if (!current()) throw new Error('Workflow stopped because the session or workspace changed')
    },
  }
}
