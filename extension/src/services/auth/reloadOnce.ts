const RELOADED = 'wapro_reloaded_for:';

/** Whether the panel may load itself again for the account: once until an account is connected, so it cannot go on for ever. */
export function mayReloadFor(account: string): boolean {
  try {
    if (sessionStorage.getItem(RELOADED + account)) return false;
    sessionStorage.setItem(RELOADED + account, '1');
    return true;
  } catch {
    return false;
  }
}

/** An account works with the open database, so the next change may load the panel again. */
export function reloadDone(): void {
  try {
    Object.keys(sessionStorage).filter(key => key.startsWith(RELOADED)).forEach(key => sessionStorage.removeItem(key));
  } catch { /* Storage unavailable. */ }
}
