import type { DbCampaign } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { authService } from './authService';
import { isCloudSyncRefusal } from './billingService';
import { isSameRun, keepSentResults } from './campaignResults';
import { campaignService } from './campaignService';
import { reconcileCsvDownload } from './csvCampaignRecovery';
import { getDataProvider, hybridDataProvider, localDataProvider, remoteDataProvider } from './dataProvider';
import { sameAccount } from './dataProviders/ownRequests';
import { answerInTime } from './dataProviders/remoteProvider';
import { syncQueue } from './dataProviders/syncQueue';
import { changeIsRefused, changeWaits } from './sync/deletedHere';
import { isCloudSyncEnabled } from './syncTimeManager';

const CHECK_MS = 30_000;
const isLater = (a?: Date | string | null, b?: Date | string | null) => !!a && !!b && new Date(a) > new Date(b);

/** For a campaign that is being sent: whether it was deleted meanwhile, on this device or in the cloud. */
export function watchCampaignDeletion(campaign: DbCampaign): () => Promise<boolean> {
  let lastCheck = 0;
  return async () => {
    if (!(await campaignService.get(campaign.id!))) return true;
    if (Date.now() - lastCheck < CHECK_MS) return false;
    const deleted = await removeIfDeletedInCloud(campaign).catch(error => {
      debugLogger.warn('Cannot ask the cloud for the campaign:', error);
      return false;
    });
    lastCheck = Date.now();
    return deleted;
  };
}

/**
 * Whether the campaign was deleted in the cloud, for example in the admin portal. The copy on this device goes too.
 * Ask before sending: the sync runs too rarely for that. It throws when the cloud does not answer.
 */
export async function removeIfDeletedInCloud(campaign: DbCampaign): Promise<boolean> {
  if (!(await askCloud(() => remoteDataProvider.campaigns.isDeleted(campaign.id!, campaign.createdAt)))) return false;
  await localDataProvider.campaigns.delete(campaign.id!);
  return true;
}

/** Undefined without Cloud Sync. It throws when the cloud does not answer. */
async function askCloud<T>(ask: () => Promise<T>): Promise<T | undefined> {
  if (getDataProvider() !== hybridDataProvider || !authService.isAuthenticated()) return undefined;
  const still = sameAccount();
  if (!(await isCloudSyncEnabled())) return undefined;
  try {
    const answer = await ask();
    still();
    return answer;
  } catch (error) {
    if (await isCloudSyncRefusal(error)) return undefined;
    throw error;
  }
}

/**
 * A paused campaign as it is now, before it goes on. Another device may have sent more of it, and the sync runs too
 * rarely to know. If that device has finished it, the campaign is not paused any more. `isElsewhere`: that device still
 * sends it. It stays paused here, or it could not be cancelled here if that device never comes back. It throws when the
 * cloud does not answer.
 */
export async function latestPausedCampaign(id: string): Promise<{ campaign: DbCampaign | null; isElsewhere: boolean }> {
  const inCloud = await askCloud(async () => {
    const ask = () => remoteDataProvider.campaigns.getInTime(id);
    // A change that is sent during the question may not be in the answer.
    const waited = await changeWaits('campaign', id);
    const before = await ask();
    if (!before) {
      const local = await campaignService.get(id);
      if (local && await remoteDataProvider.campaigns.isDeleted(id, local.createdAt)) await localDataProvider.campaigns.delete(id);
      // If the cloud never had it, no other device has it, and nothing has to wait for the cloud.
      return null;
    }
    if (!waited && !(await changeWaits('campaign', id))) return before;
    // The waiting changes would replace a cancellation.
    if (before.status === 'cancelled') {
      // After them, so that it is cancelled in the cloud too.
      await campaignService.change(id, row => row.status === 'paused' ? { status: 'cancelled' } : null);
      return before;
    }
    await sendWaitingChanges(id);
    return ask();
  });
  if (!inCloud) return { campaign: await campaignService.get(id), isElsewhere: false };
  const isRefused = await changeIsRefused('campaign', id);
  let isElsewhere = false;
  const campaign = await localDataProvider.campaigns.change(id, row => {
    if (row.status !== 'paused') return null;
    // This device was the last one that sent it, and knows more than the cloud, except for a cancellation. If the cloud
    // has refused its newest run, the cloud still shows an older one.
    if (row.runId && (isSameRun(row.resumedAt, inCloud.resumedAt) || (isRefused && isLater(row.resumedAt, inCloud.resumedAt)))) {
      return inCloud.status === 'cancelled' ? { status: 'cancelled', version: Math.max(row.version ?? 0, inCloud.version ?? 0) } : null;
    }
    isElsewhere = inCloud.status === 'running';
    const patch: Partial<DbCampaign> = {
      version: Math.max(row.version ?? 0, inCloud.version ?? 0),
      contactResults: inCloud.contactResults,
      ...(inCloud.resumedAt ? { resumedAt: inCloud.resumedAt } : {}),
      ...(['completed', 'cancelled'].includes(inCloud.status) ? { status: inCloud.status } : {}),
      runId: undefined,
    };
    // Not left to the database, which only recognises a newer version. Both can have the same one.
    return { ...patch, ...(reconcileCsvDownload(row, patch) ?? keepSentResults(row, patch)) };
  });
  return { campaign, isElsewhere };
}

/**
 * The cloud must know what this device has done, or its answer looks like the one of another device. A change that the
 * cloud has refused does not count: it would never arrive.
 */
async function sendWaitingChanges(id: string): Promise<void> {
  // Also those that another tab has saved.
  await answerInTime(() => syncQueue.rebuildOperationsFromDatabase());
  if (await changeWaits('campaign', id)) throw new Error('The changes of this device have not reached the cloud');
}
