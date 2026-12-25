import { getCurrentDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { getCover } from './access';
import { campaignService } from './campaignService';
import { lacksFiles } from './campaignMedia';
import { SCHEDULE_MISSED } from './campaignResults';

/** Since when the panel does not work for its account. */
export const LEFT_AT_KEY = 'leftAt';

// A campaign that is less late than this is sent.
const LATE_MS = 3 * 60 * 60_000;

/** Notes when the panel stopped to work for its account. The first moment counts until the work goes on. */
export async function noteLeft(now = new Date()): Promise<void> {
  try {
    const { settings } = getCurrentDatabase();
    await settings.add({ key: LEFT_AT_KEY, value: now.toISOString(), updatedAt: now });
  } catch (error) {
    if ((error as Error)?.name !== 'ConstraintError') debugLogger.warn('The time of the stop was not saved:', error);
  }
}

/**
 * When the work goes on after a stop: campaigns whose time passed long ago, also before the stop, are not sent by
 * themselves. They are paused and the person decides. Runs before each look for campaigns that are due.
 */
export async function pauseMissedCampaigns(now = Date.now()): Promise<void> {
  const { settings } = getCurrentDatabase();
  if (!(await settings.get(LEFT_AT_KEY))) return;
  const missed = (time?: Date | string) => Boolean(time) && now - new Date(time!).getTime() > LATE_MS;
  for (const { id, status, scheduledAt } of await campaignService.getCampaigns()) {
    if (!id || status !== 'scheduled' || !missed(scheduledAt)) continue;
    // Somebody may have changed it since it was listed.
    const latest = await campaignService.get(id);
    if (getCover()) return;
    if (latest?.status !== 'scheduled' || !missed(latest.scheduledAt)) continue;
    // The device that has the files sends it.
    if (lacksFiles(latest)) continue;
    await campaignService.update(id, { status: 'paused', pausedAt: new Date(), failureReason: SCHEDULE_MISSED });
  }
  // Only now, so a panel that closes in between does the rest at the next start. Not when it has stopped again.
  if (!getCover()) await settings.delete(LEFT_AT_KEY);
}
