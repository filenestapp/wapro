import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { callLogSyncManager } from '../../src/services/sync/callLogSyncManager';
import { networkManager } from '../../src/services/networkManager';
import { currentAccount } from '../../src/services/currentAccount';

vi.mock('../../src/services/currentAccount', async (original) => ({
  ...await original<object>(), currentAccount: vi.fn(() => 'one'),
}));
vi.mock('../../src/services/lastAccount', async (original) => ({ ...await original<object>(), rememberAccount: vi.fn() }));

const manager = appStartupManager as any;

// A panel syncs for one account. The first one starts in place, another one only after a restart. Sign-out stops
// sync at once.
describe('session changes after startup', () => {
  let signedIn = true;

  beforeEach(() => {
    signedIn = true;
    manager.cleanupStartupListeners();
    manager.state = { ...manager.state, isInitialized: true, authStatus: 'offline', networkStatus: 'online' };
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
    vi.spyOn(authService, 'isNumberConfirmed').mockReturnValue(true);
    vi.spyOn(manager, 'rebuildSyncQueue').mockResolvedValue(undefined);
    vi.spyOn(networkManager, 'checkNetworkStatus').mockResolvedValue(true);
    vi.mocked(currentAccount).mockReturnValue('one');
    vi.spyOn(chatListSyncManager, 'stopInterval').mockImplementation(() => {});
    vi.spyOn(callLogSyncManager, 'stopInterval').mockImplementation(() => {});
    manager.watchSessionChanges();
  });
  afterEach(() => {
    manager.cleanupStartupListeners();
    vi.restoreAllMocks();
  });

  const signedInAs = (account: string) => {
    signedIn = true;
    vi.mocked(currentAccount).mockReturnValue(account);
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
  };

  it('a sign-in in a guest-started panel starts sync in place, once it is connected', async () => {
    const online = vi.spyOn(manager, 'handleOnlineInitialization').mockResolvedValue(undefined);
    vi.mocked(authService.isNumberConfirmed).mockReturnValue(false);
    signedInAs('one');
    await vi.waitFor(() => expect(manager.state.authStatus).toBe('offline'));
    expect(online).not.toHaveBeenCalled();
    vi.mocked(authService.isNumberConfirmed).mockReturnValue(true);
    signedInAs('one');
    await vi.waitFor(() => expect(online).toHaveBeenCalledOnce());
    expect(manager.needsRestartForSync()).toBe(false);
  });

  it('after a sign-in with another account, sync stays off until restart', async () => {
    const online = vi.spyOn(manager, 'handleOnlineInitialization').mockResolvedValue(undefined);
    const sync = vi.spyOn(manager, 'performBidirectionalSync');
    signedInAs('one');
    await vi.waitFor(() => expect(online).toHaveBeenCalledOnce());
    signedIn = false;
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: false } }));
    signedInAs('two');
    window.dispatchEvent(new Event('network:recovered'));
    await expect(appStartupManager.triggerSync()).resolves.toBe(false);
    expect(manager.needsRestartForSync()).toBe(true);
    expect(sync).not.toHaveBeenCalled();
    expect(online).toHaveBeenCalledOnce();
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
