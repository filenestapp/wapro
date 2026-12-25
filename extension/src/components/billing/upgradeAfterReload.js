const KEY = 'wapro_upgrade_after_reload';

/** Keeps what the upgrade dialog has to say until the panel is loaded again for the account. */
export function keepUpgrade(account, detail) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ account, detail }));
  } catch { /* Storage unavailable. */ }
}

/** Once. What was kept for another account is dropped. */
export function takeUpgrade(account) {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    return kept?.account === account ? kept.detail : null;
  } catch {
    return null;
  }
}
