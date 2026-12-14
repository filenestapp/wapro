import { authService } from '../../../services/authService';
import type { DbCampaign } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createCampaignOps = ({ db, log }: Deps) => ({
  async addCampaign(campaign: any) {
    try {
      const id = campaign.id || authService.generateUniqueId('campaign');
      await db.campaigns.add({ ...campaign, id });
      await log('info', `Campaign created: ${campaign.name}`, { campaignId: id });
      return id;
    } catch (error: any) {
      await log('error', `Failed to create campaign: ${campaign.name}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async updateCampaign(id: string, updates: any) {
    try {
      await db.campaigns.update(id, updates);
      await log('info', `Campaign updated: ${id}`, { updates });
      return true;
    } catch (error: any) {
      await log('error', `Failed to update campaign: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async getCampaigns(status: string | null = null) {
    try {
      if (status) {
        const allCampaigns = await db.campaigns.toArray();
        return allCampaigns.filter(campaign => campaign.status === status);
      }
      return await db.campaigns.toArray();
    } catch (error: any) {
      await log('error', 'Failed to fetch campaigns', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async getCampaign(id: string): Promise<DbCampaign | null> {
    try {
      return (await db.campaigns.get(id)) ?? null;
    } catch (error: any) {
      await log('error', `Failed to get campaign: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async deleteCampaign(id: string) {
    try {
      await db.campaigns.delete(id);
      await log('info', `Campaign deleted: ${id}`);
    } catch (error: any) {
      await log('error', `Failed to delete campaign: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async bulkUpsertCampaigns(campaigns: Array<any>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    try {
      await db.transaction('rw', db.campaigns, async () => {
        for (const campaign of campaigns) {
          if (campaign.id) {
            const existing = await db.campaigns.get(campaign.id);
            if (existing) {
              await db.campaigns.update(campaign.id, {
                ...campaign,
                updatedAt: new Date(),
              });
              updatedIds.push(campaign.id);
            } else {
              await db.campaigns.add({
                ...campaign,
                createdAt: new Date(),
                updatedAt: new Date(),
              });
              addedIds.push(campaign.id);
            }
          } else {
            const id = authService.generateUniqueId('campaign');
            await db.campaigns.add({
              ...campaign,
              id,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
            addedIds.push(id);
          }
        }
      });

      await log('info', `Bulk upsert campaigns completed`, { addedIds, updatedIds });
      return { addedIds, updatedIds };
    } catch (error: any) {
      await log('error', 'Failed to bulk upsert campaigns', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },
});

// Export type for IDE support
export type CampaignOps = ReturnType<typeof createCampaignOps>;
