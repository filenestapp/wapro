import { describe, expect, it, vi } from 'vitest';
import { resolveCurrentAccountBusinessStatus } from '../../content/utils/businessAccount';

describe('resolveCurrentAccountBusinessStatus', () => {
  it('uses the profile API as the authoritative Business status', async () => {
    const isBusiness = vi.fn().mockReturnValue(true);

    await expect(
      resolveCurrentAccountBusinessStatus(
        { profile: { isBusiness } },
        { isBusiness: false }
      )
    ).resolves.toBe(true);
    expect(isBusiness).toHaveBeenCalledOnce();
  });

  it('accepts an asynchronous profile API result', async () => {
    await expect(
      resolveCurrentAccountBusinessStatus(
        { profile: { isBusiness: vi.fn().mockResolvedValue(false) } },
        { isBusiness: true }
      )
    ).resolves.toBe(false);
  });

  it('falls back to contact data when the profile status is unavailable', async () => {
    await expect(
      resolveCurrentAccountBusinessStatus(
        { profile: { isBusiness: vi.fn().mockReturnValue(undefined) } },
        { isBusiness: true }
      )
    ).resolves.toBe(true);
  });
});
