import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appStartupManager } from '../../src/services/appStartupManager';
import { setConnection } from '../../src/services/access';
import { authService } from '../../src/services/authService';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { callLogSyncManager } from '../../src/services/sync/callLogSyncManager';
import { networkManager } from '../../src/services/networkManager';
import { currentAccount } from '../../src/services/currentAccount';

vi.mock('../../src/services/currentAccount', async (original) => ({
  ...await original<object>(), currentAccount: vi.fn(() => 'one'),
}));

const manager = appStartupManager as any;

// The first account starts in place, another one loads the panel again (accountDatabase.test.ts). Sign-out stops sync
// at once.
describe('session changes after startup', () => {
  let signedIn = true;

  beforeEach(() => {
    signedIn = true;
    manager.cleanupStartupListeners();
    manager.state = { ...manager.state, isInitialized: true, authStatus: 'offline', networkStatus: 'online' };
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
    setConnection('connected');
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
    setConnection('waiting');
    signedInAs('one');
    await vi.waitFor(() => expect(manager.state.authStatus).toBe('offline'));
    expect(online).not.toHaveBeenCalled();
    setConnection('connected');
    signedInAs('one');
    await vi.waitFor(() => expect(online).toHaveBeenCalledOnce());
  });

  it('sign-out stops sync', () => {
    manager.state.authStatus = 'online';
    signedIn = false;
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: false } }));
    expect(manager.state.authStatus).toBe('offline');
    expect(chatListSyncManager.stopInterval).toHaveBeenCalled();
  });
});
