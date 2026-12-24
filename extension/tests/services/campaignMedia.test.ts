import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { billingService } from '../../src/services/billingService';
import { campaignService } from '../../src/services/campaignService';
import { hybridDataProvider as data } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import ScheduledCampaignManager from '../../src/services/scheduledCampaignManager';
import { createSendCampaignMessage } from '../../src/services/sendCampaignMessage';
import { campaignSyncManager } from '../../src/services/sync/campaignSyncManager';
import { whatsappService } from '../../src/services/whatsapp';
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database';

const FILE = 'data:image/png;base64,AAAA';
const media = [
  { id: 'local', type: 'image/png', name: 'a.png', data: FILE, caption: 'one' },
  { id: 'cloud', type: 'image/png', name: 'b.png', data: 'https://files/b', caption: 'two' },
];
const inCloud = [{ id: 'local', type: 'image/png', name: 'a.png', caption: 'one' }, media[1]];
let sent: Array<{ request: string; body: any }>;
let changes: any[];
let offline: boolean;
let send: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  sent = []; changes = []; offline = false;
  await initializeDatabase('15550000103@c.us', { skipDefaults: true });
  await Promise.all(db.tables.map(table => table.clear()));
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
  await syncQueue.clearQueue();
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({
    ...state, userId: 1, isOnline: true, userAuth: { tenant: { id: 10 } }, lastPermissions: { operations: { 'bulk-message:send': true } },
  }) as any);
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any);
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, { method = 'GET', body }: any = {}) => {
    if (offline) throw new TypeError('Failed to fetch');
    if (method !== 'GET' && path.includes('campaign')) sent.push({ request: `${method} ${path}`, body });
    if (path.startsWith('/user/sync/campaigns')) return { code: 0, data: { campaigns: changes } };
    return { code: 0, data: { id: 'c1', ...body } };
  }) as any);
  send = vi.spyOn(whatsappService, 'request').mockResolvedValue(null as any);
  data.setOnlineStatus(true);
  data.setSyncEnabled(true);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => closeAllDatabases());

const create = (change = {}) => campaignService.create({
  id: 'c1', name: 'One', contactIds: ['1@c.us'], status: 'paused', messageMedia: structuredClone(media), ...change,
} as any);
const stored = async () => (await db.campaigns.get('c1'))!;

it('a file that was not uploaded stays on the device, whatever sends the campaign', async () => {
  await create();
  await campaignService.update('c1', { messageMedia: structuredClone(media) } as any);
  await campaignService.bulkUpsert([{ ...(await stored()), id: 'c1' }] as any);
  offline = true;
  await campaignService.update('c1', { name: 'Two', messageMedia: structuredClone(media) } as any);
  offline = false;
  await syncQueue.processQueue();
  await campaignSyncManager.performSync();
  await (campaignSyncManager as any).resolveConflicts([{ campaignId: 'c1', localCampaign: await stored(), remoteCampaign: { version: 0 } }], {});

  const withMedia = sent.filter(({ body }) => body?.messageMedia);
  expect(new Set(withMedia.map(({ request }) => request))).toEqual(new Set([
    'POST /user/campaigns', 'PATCH /user/campaigns/c1', 'PUT /user/sync/campaigns/c1',
  ]));
  for (const { body } of withMedia) expect(body.messageMedia).toEqual(inCloud);
  expect(JSON.stringify(sent)).not.toContain('base64');
  expect((await stored()).messageMedia).toEqual(media);
});

it('a newer version from the cloud keeps the file of this device', async () => {
  await create();
  changes = [{ ...(await stored()), name: 'Renamed', messageMedia: inCloud, version: 9 }];
  await campaignSyncManager.performSync();
  expect(await stored()).toMatchObject({ name: 'Renamed', messageMedia: media });
});

it('another device does not send the campaign without the file, and leaves a scheduled one alone', async () => {
  await create({ messageMedia: inCloud, status: 'scheduled', scheduledAt: new Date(Date.now() - 1000) });
  await new ScheduledCampaignManager(60_000).checkScheduledCampaigns();
  expect(await stored()).toMatchObject({ status: 'scheduled' });

  await campaignService.update('c1', { status: 'running' });
  const result = await createSendCampaignMessage(await stored(), 0, () => {}).process();
  expect(result).toMatchObject({ status: 'failed', failureReason: expect.stringContaining('not uploaded') });
  expect(send).not.toHaveBeenCalledWith('SEND_FILE_MESSAGE', expect.anything());
});
