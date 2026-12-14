const READINESS_RELOAD_STORAGE_KEY = 'wa-pro-readiness-reload-at';
const READINESS_RELOAD_COOLDOWN_MS = 5 * 60 * 1000;

interface ReadinessRecoveryRuntime {
  alert: (message: string) => void;
  location: {
    reload: () => void;
  };
  sessionStorage: Pick<Storage, 'getItem' | 'setItem'>;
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
    try {
      runtime.alert(
        'WA Pro could not reconnect to WhatsApp. An automatic reload was already attempted. Please reload the page manually if the problem continues.',
      );
    } catch {
      // The host may suppress modal dialogs.
    }
    return false;
  }

  try {
    runtime.alert(
      'WA Pro could not initialize WhatsApp. The page will now reload and try again.',
    );
  } catch {
    // Reload even when the host suppresses modal dialogs.
  }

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
