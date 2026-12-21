import { DbCampaign } from "../types/whatsapp";
import { debugLogger } from '../utils/debug';
import { campaignService } from "./campaignService";
import { createSendCampaignMessage } from "./sendCampaignMessage";
import { authService } from "./authService";
import { captureBulkSession } from "./bulkDispatchSession";
import { GUEST_LIMIT_REASON, admitGuestDispatch } from "./guestBulkGate";

// Campaigns being taken in this panel, shared by every manager instance, so two managers never
// dispatch the same campaign. (Two panels are separate contexts; see the PR notes.)
const claimedCampaignIds = new Set<string>();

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
        for (const listed of dueCampaigns) {
            if (!listed.id || claimedCampaignIds.has(listed.id)) continue;
            claimedCampaignIds.add(listed.id);
            try {
              await this.processClaimedCampaign(listed.id);
            } finally {
              claimedCampaignIds.delete(listed.id);
            }
        }
    }

    private async processClaimedCampaign(id: string) {
            const session = captureBulkSession();
            // Re-read: another panel or an earlier pass may have started or changed it.
            const campaign = await campaignService.get(id).catch(() => null);
            if (!session.current() || !campaign || campaign.status !== 'scheduled') return;
            // The account (or guest allowance) must allow bulk sends; otherwise it stays scheduled.
            if (authService.getState().lastPermissions?.operations?.['bulk-message:send'] !== true) return;
            try {
                debugLogger.log(`Processing scheduled campaign ${campaign.name} with ${campaign.contactIds?.length || 0} contacts`);

                // Option A: a guest campaign is charged to the guest allowance when it runs. Over
                // the limit it waits (paused) until the user signs in or tomorrow's allowance.
                const admission = admitGuestDispatch({
                    isAuthenticated: authService.isAuthenticated(),
                    recipientCount: campaign.contactIds?.length || 0,
                    chargedOn: campaign.guestChargedOn,
                    // Runs in the background: the campaign card shows the reason instead.
                    prompt: false,
                });
                if (!admission.allowed) {
                    // Only if nobody started it meanwhile (another panel may have taken it).
                    const latest = await campaignService.get(id).catch(() => null);
                    if (!session.current() || latest?.status !== 'scheduled') return;
                    await campaignService.update(campaign.id!, {
                        status: 'paused',
                        pausedAt: new Date(),
                        failureReason: GUEST_LIMIT_REASON,
                    });
                    return;
                }

                // Update campaign status to running
                await campaignService.update(campaign.id!, {
                    status: 'running',
                    ...(admission.charged ? { guestChargedOn: admission.chargedOn } : {}),
                });

                if (!session.current()) return;
                // Send messages using SendCampaignMessage service
                const sender = createSendCampaignMessage(
                    campaign,
                    campaign.messageDelay || 30000,
                    (status: any) => {
                        // Update progress using the service's callback
                        debugLogger.log(`Campaign ${campaign.name} progress:`, status);
                    },
                    session
                );

                // Process all messages using the service
                await sender.process();
            } catch (error: any) {
                if (!session.current()) return;
                debugLogger.error(`Failed to process campaign ${campaign.id}:`, error);
                await campaignService.update(campaign.id!, {
                    status: 'failed',
                    failedAt: new Date(),
                    failureReason: error.message || JSON.stringify(error)
                });
            }
    }
}

export default ScheduledCampaignManager;

// Static methods for easier usage
export const createScheduledCampaignManager = (frequency: number = 10000) => {
    return new ScheduledCampaignManager(frequency);
};