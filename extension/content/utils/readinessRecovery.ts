const READINESS_RELOAD_STORAGE_KEY = 'wa-pro-readiness-reload-at';
const READINESS_RELOAD_COOLDOWN_MS = 5 * 60 * 1000;

interface ReadinessRecoveryRuntime {
  notify?: (message: string) => void;
  alert?: (message: string) => void;
  document?: Pick<Document, 'body' | 'createElement' | 'getElementById'>;
  location: {
    reload: () => void;
  };
  sessionStorage: Pick<Storage, 'getItem' | 'setItem'>;
}

function showNonBlockingNotice(runtime: ReadinessRecoveryRuntime, message: string): void {
  if (typeof runtime.notify === 'function') {
    try {
      runtime.notify(message);
      return;
    } catch {
      // Ignore host notification errors.
    }
  }

  try {
    const doc = runtime.document;
    if (doc?.body) {
      const existing = doc.getElementById?.('wa-pro-readiness-notice');
      if (existing) {
        existing.textContent = message;
        return;
      }
      const banner = doc.createElement('div');
      banner.id = 'wa-pro-readiness-notice';
      banner.setAttribute('role', 'status');
      banner.textContent = message;
      banner.style.cssText =
        'position:fixed;bottom:16px;right:16px;z-index:999999;max-width:360px;' +
        'padding:12px 16px;border-radius:10px;background:#5B3BEA;color:#fff;' +
        'font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.4;' +
        'box-shadow:0 8px 24px rgba(22,19,43,0.28);';
      doc.body.appendChild(banner);
      return;
    }
  } catch {
    // DOM may not be writable yet; fall back to console warning.
  }

  console.warn('[WA Pro Readiness]', message);
}

export function recoverFromReadinessFailure(
  runtime: ReadinessRecoveryRuntime,
  now: number = Date.now(),
): boolean {
  let lastReloadAt = 0;
  try {
    lastReloadAt = Number(
      runtime.sessionStorage.getItem(READINESS_RELOAD_STORAGE_KEY),
    );
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }

  if (
    Number.isFinite(lastReloadAt) &&
    lastReloadAt > 0 &&
    now - lastReloadAt < READINESS_RELOAD_COOLDOWN_MS
  ) {
    showNonBlockingNotice(
      runtime,
      'WA Pro could not reconnect to WhatsApp. Please reload the page manually if the problem continues.',
    );
    return false;
  }

  showNonBlockingNotice(
    runtime,
    'WA Pro could not initialize WhatsApp. Reloading automatically to reconnect...',
  );

  try {
    runtime.sessionStorage.setItem(
      READINESS_RELOAD_STORAGE_KEY,
      String(now),
    );
  } catch {
    // Reload still provides the best recovery path without storage.
  }

  runtime.location.reload();
  return true;
}
