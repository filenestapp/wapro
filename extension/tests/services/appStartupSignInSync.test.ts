import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { callLogSyncManager } from '../../src/services/sync/callLogSyncManager';

const manager = appStartupManager as any;

// A sign-in in a panel that started as a guest does not switch the running sync to the new
// account; sync starts on the next start. Sign-out stops sync at once.
describe('session changes after startup', () => {
  let signedIn = true;

  beforeEach(() => {
    signedIn = true;
    manager.cleanupStartupListeners();
    manager.sessionChangedSinceStartup = false;
    manager.state = { ...manager.state, isInitialized: true, authStatus: 'offline', networkStatus: 'online' };
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
    vi.spyOn(chatListSyncManager, 'stopInterval').mockImplementation(() => {});
    vi.spyOn(callLogSyncManager, 'stopInterval').mockImplementation(() => {});
    manager.watchSessionChanges();
  });
  afterEach(() => {
    manager.cleanupStartupListeners();
    vi.restoreAllMocks();
  });

  it('a sign-in in a guest-started panel does not start sync in place', async () => {
    const sync = vi.spyOn(manager, 'performBidirectionalSync');
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
    expect(manager.state.authStatus).toBe('offline');
    expect(manager.needsRestartForSync()).toBe(true);
    await expect(appStartupManager.triggerSync()).resolves.toBe(false);
    expect(sync).not.toHaveBeenCalled();
  });

  it('after sign-out and a new sign-in, network recovery and sync stay off until restart', async () => {
    manager.state.authStatus = 'online';
    signedIn = false;
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: false } }));
    signedIn = true;
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
    const recovery = vi.spyOn(manager, 'handleNetworkRecovery').mockResolvedValue(undefined);
    manager.startNetworkMonitoring();
    window.dispatchEvent(new Event('network:recovered'));
    expect(recovery).not.toHaveBeenCalled();
    await expect(appStartupManager.triggerSync()).resolves.toBe(false);
    expect(manager.needsRestartForSync()).toBe(true);
  });

  it('a panel that started signed in does not need a restart', () => {
    manager.state.authStatus = 'online';
    expect(manager.needsRestartForSync()).toBe(false);
  });

  it('sign-out stops sync', () => {
    manager.state.authStatus = 'online';
    signedIn = false;
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: false } }));
    expect(manager.state.authStatus).toBe('offline');
    expect(chatListSyncManager.stopInterval).toHaveBeenCalled();
  });
});
