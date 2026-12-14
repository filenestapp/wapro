import { DbCampaign } from "../types/whatsapp";
import { debugLogger } from '../utils/debug';
import { campaignService } from "./campaignService";
import { createSendCampaignMessage } from "./sendCampaignMessage";

class ScheduledCampaignManager {
    private intervalId: NodeJS.Timeout | null = null;
    private frequency: number;
    constructor(frequency: number = 60000) {
        this.frequency = frequency;
    }

    public setFrequency(frequency: number): ScheduledCampaignManager {
        this.frequency = frequency;
        return this;
    }

    public async start() {
        if (this.intervalId) return;
        this.intervalId = setInterval(() => this.checkScheduledCampaigns(), this.frequency);
    }
    public stop() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
    }

    public async checkScheduledCampaigns() {
        debugLogger.log('check scheduled campaign');
        try {
            const campaigns = await campaignService.getCampaigns();
            const dueCampaigns = campaigns.filter(c =>
                c.status === 'scheduled' &&
                c.scheduledAt &&
                new Date(c.scheduledAt) <= new Date()
            );

            if (dueCampaigns.length > 0) {
                await this.processDueScheduledCampaigns(dueCampaigns);
            }
        } catch (error) {
            debugLogger.error('Failed to check scheduled campaigns:', error);
        }
    }

    public async processDueScheduledCampaigns(dueCampaigns: DbCampaign[]) {
        for (const campaign of dueCampaigns) {
            try {
                debugLogger.log(`Processing scheduled campaign ${campaign.name} with ${campaign.contactIds?.length || 0} contacts`);

                // Update campaign status to running
                await campaignService.update(campaign.id!, { status: 'running' });

                // Send messages using SendCampaignMessage service
                const sender = createSendCampaignMessage(
                    campaign,
                    campaign.messageDelay || 30000,
                    (status: any) => {
                        // Update progress using the service's callback
                        debugLogger.log(`Campaign ${campaign.name} progress:`, status);
                    }
                );

                // Process all messages using the service
                await sender.process();
            } catch (error: any) {
                debugLogger.error(`Failed to process campaign ${campaign.id}:`, error);
                await campaignService.update(campaign.id!, {
                    status: 'failed',
                    failedAt: new Date(),
                    failureReason: error.message || JSON.stringify(error)
                });
            }
        }
    }
}

export default ScheduledCampaignManager;

// Static methods for easier usage
export const createScheduledCampaignManager = (frequency: number = 10000) => {
    return new ScheduledCampaignManager(frequency);
};