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
