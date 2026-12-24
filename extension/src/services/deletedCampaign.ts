import type { DbCampaign } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { authService } from './authService';
import { isCloudSyncRefusal } from './billingService';
import { campaignService } from './campaignService';
import { getDataProvider, hybridDataProvider, localDataProvider, remoteDataProvider } from './dataProvider';
import { sameAccount } from './dataProviders/ownRequests';
import { isCloudSyncEnabled } from './syncTimeManager';

const CHECK_MS = 30_000;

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
  if (getDataProvider() !== hybridDataProvider || !authService.isAuthenticated()) return false;
  const still = sameAccount();
  if (!(await isCloudSyncEnabled())) return false;
  try {
    if (!(await remoteDataProvider.campaigns.isDeleted(campaign.id!, campaign.createdAt))) return false;
  } catch (error) {
    if (await isCloudSyncRefusal(error)) return false;
    throw error;
  }
  still();
  await localDataProvider.campaigns.delete(campaign.id!);
  return true;
}
