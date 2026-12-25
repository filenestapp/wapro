import type { CampaignMedia } from '../types/whatsapp';

const isLocalFile = (value: unknown) => typeof value === 'string' && value.startsWith('data:');

/**
 * What the cloud gets of a campaign. A file that was not uploaded stays on this device: its content would take storage
 * that nobody counts.
 */
export function withoutLocalFiles<T extends { messageMedia?: CampaignMedia[] }>(stored: T): T {
  // Which panel of this device sends it does not matter elsewhere.
  const { runId: _runId, ...campaign } = stored as T & { runId?: string };
  if (!Array.isArray(campaign.messageMedia)) return campaign as unknown as T;
  return {
    ...campaign,
    messageMedia: campaign.messageMedia.map(media => (media && typeof media === 'object'
      ? Object.fromEntries(Object.entries(media).filter(([, value]) => !isLocalFile(value)))
      : media)),
  } as unknown as T;
}

/** The media of a campaign from the cloud, with the files that only this device has. */
export const withStoredFiles = (media: CampaignMedia[], stored: CampaignMedia[] = []): CampaignMedia[] =>
  media.map((item, index) => {
    const own = stored[index];
    return !item?.data && isLocalFile(own?.data) && own.name === item?.name ? { ...item, data: own.data } : item;
  });

/** Whether a file of the campaign is only on another device. */
export const lacksFiles = (campaign: { messageMedia?: CampaignMedia[] }): boolean =>
  Array.isArray(campaign.messageMedia) && campaign.messageMedia.some(media => !media?.data);
