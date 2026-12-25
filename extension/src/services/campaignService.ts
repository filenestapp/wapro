import type { DbCampaign } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type {
  CampaignChange,
  CampaignChangeOptions,
  CampaignCreatePayload,
  CampaignUpdatePayload,
} from './dataProviders/types';

export const campaignService = {
  async list(): Promise<DbCampaign[]> {
    return getDataProvider().campaigns.list();
  },

  async get(id: string): Promise<DbCampaign | null> {
    return getDataProvider().campaigns.get(id);
  },

  async create(payload: CampaignCreatePayload): Promise<DbCampaign> {
    return getDataProvider().campaigns.create(payload);
  },

  async update(id: string, payload: CampaignUpdatePayload): Promise<DbCampaign | null> {
    return getDataProvider().campaigns.update(id, payload);
  },

  async change(id: string, change: CampaignChange, options?: CampaignChangeOptions): Promise<DbCampaign | null> {
    return getDataProvider().campaigns.change(id, change, options);
  },

  async delete(id: string): Promise<void> {
    await getDataProvider().campaigns.delete(id);
  },

  async start(id: string): Promise<DbCampaign | null> {
    return getDataProvider().campaigns.start(id);
  },

  async pause(id: string): Promise<DbCampaign | null> {
    return getDataProvider().campaigns.pause(id);
  },

  async resume(id: string): Promise<DbCampaign | null> {
    return getDataProvider().campaigns.resume(id);
  },

  async cancel(id: string): Promise<DbCampaign | null> {
    return getDataProvider().campaigns.cancel(id);
  },

  async bulkUpsert(campaigns: Array<CampaignCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().campaigns.bulkUpsert(campaigns);
  },

  async updateContactResult(campaignId: string, contactId: string, result: {
    status: 'success' | 'failed' | 'pending' | 'sent';
    error?: string;
    sentAt?: Date | string;
    messageId?: string;
  }, mediaIndex?: number): Promise<void> {
    const campaign = await this.get(campaignId);
    if (!campaign) {
      throw new Error(`Campaign ${campaignId} not found`);
    }

    const contactResults = campaign.contactResults || [];

    if(contactResults instanceof Array){
      // Handle legacy array format
      const existingIndex = contactResults.findIndex(r => r.contactId === contactId);
      const updatedResult = {
        contactId,
        status: result.status,
        error: result.error,
        sentAt: result.sentAt ? new Date(result.sentAt) : new Date(),
        mediaIndex: mediaIndex || 0,
        messageId: result.messageId
      };

      if (existingIndex >= 0) {
        contactResults[existingIndex] = updatedResult;
      } else {
        contactResults.push(updatedResult);
      }
    } else if(typeof contactResults === 'object') {
      // Handle new map format

      const updatedResult = {
        contactId,
        status: result.status,
        error: result.error,
        sentAt: result.sentAt ? new Date(result.sentAt) : new Date(),
        mediaIndex: mediaIndex || 0,
        messageId: result.messageId
      };

      // Find existing result for this media index or add new one
      const existingIndex = mediaIndex || 0;
      const existingResult = contactResults.get(contactId);
      if (existingResult) {
        const existingResultIndex = existingResult.findIndex(r => r.mediaIndex === existingIndex);
        if(existingResultIndex >= 0){
          existingResult[existingResultIndex] = updatedResult;
          contactResults.set(contactId, existingResult);
        }
      }
    }

    // Update success and failed counts
    let successCount = campaign.successCount || 0;
    let failedCount = campaign.failedCount || 0;
    if(result.status === 'success'){
      successCount++;
    }else if(result.status === 'failed'){
      failedCount++;
    }

    await this.update(campaignId, {
      contactResults,
      successCount,
      failedCount
    });
  },

  // Alias methods for backward compatibility with dbUtils
  async getCampaigns(): Promise<DbCampaign[]> {
    return this.list();
  },

  async addCampaign(payload: CampaignCreatePayload): Promise<DbCampaign> {
    return this.create(payload);
  },

  async updateCampaign(id: string, payload: CampaignUpdatePayload): Promise<DbCampaign | null> {
    return this.update(id, payload);
  },

  async deleteCampaign(id: string): Promise<void> {
    return this.delete(id);
  },
};

export type { CampaignCreatePayload, CampaignUpdatePayload };