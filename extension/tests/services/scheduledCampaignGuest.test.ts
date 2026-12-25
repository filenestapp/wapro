import { saveSession } from '../helpers/session';
import { sessionKey } from '../../src/services/auth/sessionStore';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ campaigns: new Map<string, any>(), sends: [] as string[] }));
vi.mock('../../src/services/campaignService', async () => ({
  campaignService: {
    change: (await import('../helpers/campaignChange')).changeWith((id) => store.campaigns.get(id) ?? null, async (id, patch) => {
      store.campaigns.set(id, { ...store.campaigns.get(id), ...patch });
      return { ...store.campaigns.get(id) };
    }),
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

import { closeUserDatabase, db, initializeDatabase } from '../../src/utils/database';
import { setConnection, setCover } from '../../src/services/access';
import { SCHEDULE_MISSED } from '../../src/services/campaignResults';
import { LEFT_AT_KEY } from '../../src/services/missedCampaigns';
import { noteLeft } from '../../src/services/missedCampaigns';
import ScheduledCampaignManager from '../../src/services/scheduledCampaignManager';
import { authService } from '../../src/services/authService';
import { GUEST_LIMIT_REASON } from '../../src/services/guestBulkGate';
import { cacheSubscriptionSnapshot, getCachedSubscriptionSnapshot } from '../../src/services/billingService';
import { GUEST_BULK_CAMPAIGN_PAUSED, guestBulkLimit } from '../../src/services/guestBulkLimit';

const due = (id: string, contacts: number) => ({
  id,
  name: id,
  status: 'scheduled',
  scheduledAt: new Date(Date.now() - 1000),
  contactIds: Array.from({ length: contacts }, (_, i) => `${i}@c.us`),
});

describe('scheduled campaigns and the guest limit', () => {
  beforeAll(() => initializeDatabase('guest-campaigns'));
  afterAll(() => closeUserDatabase('guest-campaigns'));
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

  it('without bulk-message:send (e.g. a role without it) a due campaign stays scheduled', async () => {
    vi.spyOn(authService, 'getState').mockReturnValue({ lastPermissions: { operations: {} } } as any);
    store.campaigns.set('role', due('role', 1));
    await new ScheduledCampaignManager(60000).checkScheduledCampaigns();
    expect(store.sends).toEqual([]);
    expect(store.campaigns.get('role').status).toBe('scheduled');
  });

  it.each([
    ['a Free workspace waits above 20 recipients', 7, false, 21, 'paused'],
    ['a Free workspace sends to 20 recipients', 7, false, 20, 'sent'],
    ['a plan with bulk campaigns has no limit', 7, true, 500, 'sent'],
    ['the plan of another workspace does not count', 8, true, 21, 'paused'],
  ])('%s', async (_, snapshotTenant, bulkCampaigns, contacts, outcome) => {
    vi.mocked(authService.isAuthenticated).mockReturnValue(true);
    vi.mocked(authService.getState).mockReturnValue({
      lastPermissions: { operations: { 'bulk-message:send': true } }, userAuth: { tenant: { id: 7 } },
    } as any);
    localStorage.setItem('wapro-subscription-snapshot', JSON.stringify({ tenantId: snapshotTenant, features: { bulk_campaigns: bulkCampaigns } }));
    store.campaigns.set('c', due('c', contacts));
    await new ScheduledCampaignManager(60000).checkScheduledCampaigns();
    expect(store.sends).toEqual(outcome === 'sent' ? ['c'] : []);
    if (outcome === 'paused') expect(store.campaigns.get('c').failureReason).toBe(GUEST_LIMIT_REASON);
    expect(opened).toBe(0);
  });

  it('a paid plan that the full storage could not keep still has no limit', async () => {
    vi.mocked(authService.isAuthenticated).mockReturnValue(true);
    vi.mocked(authService.getState).mockReturnValue({
      lastPermissions: { operations: { 'bulk-message:send': true } }, userAuth: { tenant: { id: 7 } },
    } as any);
    const session = (id: number) => saveSession({ user: { id }, tenant: { id: 7 } });
    session(1);
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new Error('quota'); });
    cacheSubscriptionSnapshot({ tenantId: 7, features: { bulk_campaigns: true } } as any);
    store.campaigns.set('c', due('c', 500));
    await new ScheduledCampaignManager(60000).checkScheduledCampaigns();
    expect(store.sends).toEqual(['c']);

    session(2);
    expect(getCachedSubscriptionSnapshot()).toBeNull();
    session(1);
    expect(getCachedSubscriptionSnapshot()).not.toBeNull();
    // The storage refused the session too.
    localStorage.removeItem(sessionKey('6580001111@c.us'));
    expect(getCachedSubscriptionSnapshot()).not.toBeNull();
    cacheSubscriptionSnapshot(null);
    expect(getCachedSubscriptionSnapshot()).toBeNull();
  });

  it.each([['while the account is connecting', () => setConnection('connecting')], ['while the panel is covered', () => setCover('SEAT_DISABLED')]])(
    'waits %s, and asks before it sends what is long overdue', async (_, enter) => {
      const hours = (n: number) => new Date(Date.now() - n * 3_600_000);
      await noteLeft(hours(48));
      store.campaigns.set('late', { ...due('late', 1), scheduledAt: hours(5) });
      store.campaigns.set('soon', { ...due('soon', 1), scheduledAt: hours(1) });
      const manager = new ScheduledCampaignManager(60000);
      enter();
      await manager.checkScheduledCampaigns();
      expect(store.sends).toEqual([]);
      expect([...store.campaigns.values()].map(({ status }) => status)).toEqual(['scheduled', 'scheduled']);
      expect(await db.settings.get(LEFT_AT_KEY)).toBeDefined();
      setCover(null);
      setConnection('none');
      await manager.checkScheduledCampaigns();
      expect(store.sends).toEqual(['soon']);
      expect(store.campaigns.get('late')).toMatchObject({ status: 'paused', failureReason: SCHEDULE_MISSED });
      expect(await db.settings.get(LEFT_AT_KEY)).toBeUndefined();
    });

  it('keeps the unsaved plan when only a later try saves the session', () => {
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new Error('quota'); });
    cacheSubscriptionSnapshot({ tenantId: 7, features: { bulk_campaigns: true } } as any);
    saveSession({ user: { id: 1 }, tenant: { id: 7 } });
    expect(getCachedSubscriptionSnapshot()).not.toBeNull();
    saveSession({ user: { id: 1 }, tenant: { id: 8 } });
    expect(getCachedSubscriptionSnapshot()).toBeNull();
    cacheSubscriptionSnapshot(null);
  });
});
