import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getSetting: vi.fn(),
  setSetting: vi.fn(),
}));

vi.mock('../../src/services/whatsapp', () => ({
  default: {
    getCurrentUser: mocks.getCurrentUser,
  },
}));

vi.mock('../../src/utils/database', () => ({
  db: {
    settings: {
      get: vi.fn(),
      delete: vi.fn(),
    },
  },
  dbUtils: {
    getSetting: mocks.getSetting,
    setSetting: mocks.setSetting,
  },
}));

vi.mock('../../src/services/appStartupManager', () => ({
  appStartupManager: {
    triggerSync: vi.fn(),
  },
}));

import { isCloudSyncEnabled } from '../../src/services/syncTimeManager';

describe('isCloudSyncEnabled', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSetting.mockResolvedValue(true);
  });

  it('keeps cloud sync disabled by default for Business accounts until explicitly enabled', async () => {
    mocks.getCurrentUser.mockResolvedValue({ isBusiness: true });
    mocks.getSetting.mockResolvedValue(null);

    await expect(isCloudSyncEnabled()).resolves.toBe(false);
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it('respects an explicit disabled setting for Business accounts', async () => {
    mocks.getCurrentUser.mockResolvedValue({ isBusiness: true });
    mocks.getSetting.mockResolvedValue(false);

    await expect(isCloudSyncEnabled()).resolves.toBe(false);
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it('respects an explicit enabled setting for Business accounts', async () => {
    mocks.getCurrentUser.mockResolvedValue({ isBusiness: true });
    mocks.getSetting.mockResolvedValue(true);

    await expect(isCloudSyncEnabled()).resolves.toBe(true);
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it('keeps cloud sync disabled by default for a personal account', async () => {
    mocks.getCurrentUser.mockResolvedValue({ isBusiness: false });
    mocks.getSetting.mockResolvedValue(null);

    await expect(isCloudSyncEnabled()).resolves.toBe(false);
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it('respects an enabled setting for a personal account', async () => {
    mocks.getCurrentUser.mockResolvedValue({ isBusiness: false });
    mocks.getSetting.mockResolvedValue(true);

    await expect(isCloudSyncEnabled()).resolves.toBe(true);
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });
});
