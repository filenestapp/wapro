import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ campaigns: new Map<string, any>(), sends: [] as string[] }));
vi.mock('../../src/services/campaignService', () => ({
  campaignService: {
    getCampaigns: vi.fn(async () => [...store.campaigns.values()].map((c) => ({ ...c }))),
    get: vi.fn(async (id: string) => (store.campaigns.has(id) ? { ...store.campaigns.get(id) } : null)),
    update: vi.fn(async (id: string, patch: any) => {
      store.campaigns.set(id, { ...store.campaigns.get(id), ...patch });
      return { ...store.campaigns.get(id) };
    }),
  },
}));
vi.mock('../../src/services/sendCampaignMessage', () => ({
  createSendCampaignMessage: (campaign: any) => ({
    process: async () => {
      store.sends.push(campaign.id);
      await new Promise((resolve) => setTimeout(resolve, 20));
    },
  }),
}));

import ScheduledCampaignManager from '../../src/services/scheduledCampaignManager';
import { authService } from '../../src/services/authService';
import { GUEST_LIMIT_REASON } from '../../src/services/guestBulkGate';
import { GUEST_BULK_CAMPAIGN_PAUSED, guestBulkLimit } from '../../src/services/guestBulkLimit';

const due = (id: string, contacts: number) => ({
  id,
  name: id,
  status: 'scheduled',
  scheduledAt: new Date(Date.now() - 1000),
  contactIds: Array.from({ length: contacts }, (_, i) => `${i}@c.us`),
});

describe('scheduled campaigns and the guest limit', () => {
  let opened = 0;
  const onOpen = () => { opened += 1; };
  beforeEach(() => {
    opened = 0;
    window.addEventListener('billing:open-auth', onOpen);
    localStorage.clear();
    store.campaigns.clear();
    store.sends = [];
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(false);
    // Guest permissions include the capped BulkMessage allowance.
    vi.spyOn(authService, 'getState').mockReturnValue({
      lastPermissions: { operations: { 'bulk-message:send': true } },
    } as any);
  });
  afterEach(() => {
    window.removeEventListener('billing:open-auth', onOpen);
    vi.restoreAllMocks();
  });

  it('overlapping checks (same or another manager) send each due campaign once and charge it once', async () => {
    store.campaigns.set('a', due('a', 3));
    store.campaigns.set('b', due('b', 3));
    const manager = new ScheduledCampaignManager(60000);
    const other = new ScheduledCampaignManager(60000);
    await Promise.all([manager.checkScheduledCampaigns(), manager.checkScheduledCampaigns(), other.checkScheduledCampaigns()]);
    expect(store.sends).toEqual(['a', 'b']);
    expect(store.campaigns.get('a').guestChargedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.parse(localStorage.getItem('wapro-guest-bulk-sends') || '{}').count).toBe(2);
  });

  it('a guest campaign over the limit waits as paused with the reason', async () => {
    store.campaigns.set('big', due('big', 11));
    await new ScheduledCampaignManager(60000).checkScheduledCampaigns();
    expect(store.sends).toEqual([]);
    expect(store.campaigns.get('big')).toMatchObject({ status: 'paused', failureReason: GUEST_LIMIT_REASON });
    // Background check: no dialog pops up; the campaign card shows the reason.
    expect(opened).toBe(0);
  });

  it('announces a persisted quota pause and leaves it paused after sign-in', async () => {
    for (let i = 0; i < 3; i += 1) guestBulkLimit.record();
    const announced = vi.fn();
    window.addEventListener(GUEST_BULK_CAMPAIGN_PAUSED, announced);
    try {
      store.campaigns.set('daily', due('daily', 3));
      const manager = new ScheduledCampaignManager();
      await manager.checkScheduledCampaigns();
      expect(announced).toHaveBeenCalledTimes(1);
      expect(announced.mock.calls[0][0].detail).toBe('daily');
      expect(store.campaigns.get('daily')).toMatchObject({
        id: 'daily', status: 'paused', failureReason: GUEST_LIMIT_REASON,
      });
      vi.mocked(authService.isAuthenticated).mockReturnValue(true);
      await manager.checkScheduledCampaigns();
      expect(store.sends).toEqual([]);
      expect(store.campaigns.get('daily').status).toBe('paused');
    } finally {
      window.removeEventListener(GUEST_BULK_CAMPAIGN_PAUSED, announced);
    }
  });

  it('without bulk-message:send (e.g. a Free account) a due campaign stays scheduled', async () => {
    vi.spyOn(authService, 'getState').mockReturnValue({ lastPermissions: { operations: {} } } as any);
    store.campaigns.set('free', due('free', 1));
    await new ScheduledCampaignManager(60000).checkScheduledCampaigns();
    expect(store.sends).toEqual([]);
    expect(store.campaigns.get('free').status).toBe('scheduled');
  });
});
