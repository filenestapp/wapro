import { startTimer } from './access';
import { pauseMissedCampaigns } from './missedCampaigns';
import { isOffline } from './campaignResults';
import { DbCampaign } from "../types/whatsapp";
import { debugLogger } from '../utils/debug';
import { campaignService } from "./campaignService";
import { CampaignRun } from './campaignRun';
import { createSendCampaignMessage } from "./sendCampaignMessage";
import { removeIfDeletedInCloud } from "./deletedCampaign";
import { authService } from "./authService";
import { getCurrentDatabase } from '../utils/database';
import { getDataProvider, localDataProvider, hybridDataProvider } from './dataProvider';
import { lacksFiles } from './campaignMedia';
import { cannotResumeCsv, CSV_RECOVERY_BLOCKED } from './csvCampaignRecovery';
import { captureBulkSession } from "./bulkDispatchSession";
import { GUEST_LIMIT_REASON, admitBulkDispatch } from "./guestBulkGate";
import { currentBulkTier } from "./bulkTier";
import { GUEST_BULK_CAMPAIGN_PAUSED } from "./guestBulkLimit";

// Campaigns being taken in this panel, shared by every manager instance, so two managers never
// dispatch the same campaign. (Two panels are separate contexts; see the PR notes.)
const claimedCampaignIds = new Set<string>();

// Keep a reference to the database that owns the running row. A stale
// session must never route a cleanup write through the new provider or token.
export function localClaimRecovery(id?: string, started?: Date) {
    const provider = getDataProvider();
    if (provider !== localDataProvider && provider !== hybridDataProvider) return;
    const original = getCurrentDatabase();
    return async (campaignId?: string) => {
        const targetId = campaignId ?? id;
        if (!targetId) return;
        try {
            if (!original.isOpen()) return;
            await original.transaction('rw', original.campaigns, async () => {
                const row = await original.campaigns.get(targetId);
                if (row?.status !== 'running') return;
                if (started) {
                    if (!row.resumedAt || new Date(row.resumedAt).getTime() !== started.getTime()) return;
                } else if (row.resumedAt) {
                    return;
                }
                await original.campaigns.update(targetId, { status: 'paused', pausedAt: new Date() });
            });
        } catch (error) {
            // A closed database is reconciled by the existing panel reload path.
            debugLogger.warn('Unable to pause interrupted local campaign', error);
        }
    };
}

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
        this.intervalId = startTimer('local', () => this.checkScheduledCampaigns(), this.frequency);
    }
    public stop() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
    }

    public async checkScheduledCampaigns() {
        debugLogger.log('check scheduled campaign');
        // While it is open whether the account is connected to the number, nobody knows what may be sent.
        if (authService.isWaitingForNumber()) return;
        try {
            await pauseMissedCampaigns();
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
            // It waits for the connection, and while it is open whether the account is connected to the number.
            if (isOffline() || authService.isWaitingForNumber()) return;
            const session = captureBulkSession();
            // Re-read: another panel or an earlier pass may have started or changed it.
            const campaign = await campaignService.get(id).catch(() => null);
            if (!session.current() || !campaign || campaign.status !== 'scheduled') return;
            // The account (or its allowance) must allow bulk sends; otherwise it stays scheduled.
            if (authService.getState().lastPermissions?.operations?.['bulk-message:send'] !== true) return;
            // The device that has the files sends it.
            if (lacksFiles(campaign)) return;
            let recover: ReturnType<typeof localClaimRecovery>;
            let run: CampaignRun | undefined;
            try {
                if (cannotResumeCsv(campaign)) {
                    await campaignService.update(id, { status: 'paused', pausedAt: new Date(), failureReason: CSV_RECOVERY_BLOCKED });
                    return;
                }
                try {
                    if (await removeIfDeletedInCloud(campaign)) return;
                } catch (error) {
                    // It may be deleted. A late campaign can still be sent, a sent one cannot be taken back.
                    debugLogger.warn(`Scheduled campaign ${id} waits until the cloud answers:`, error);
                    return;
                }
                // The answer can take a while. Somebody may have cancelled, moved or started it since.
                const latest = await campaignService.get(id).catch(() => null);
                if (!session.current() || latest?.status !== 'scheduled' || latest.version !== campaign.version) return;
                debugLogger.log(`Processing scheduled campaign ${campaign.name} with ${campaign.contactIds?.length || 0} contacts`);

                // Without an account or on Free, a campaign is charged to the allowance when it
                // runs. Over the limit it waits (paused) for a sign-in, an upgrade or tomorrow.
                const admission = admitBulkDispatch({
                    tier: currentBulkTier(),
                    recipientCount: campaign.contactIds?.length || 0,
                    chargedOn: campaign.guestChargedOn,
                    // Runs in the background: the campaign card shows the reason instead.
                    prompt: false,
                });
                if (!admission.allowed) {
                    // Only if nobody started it meanwhile (another panel may have taken it).
                    const latest = await campaignService.get(id).catch(() => null);
                    if (!session.current() || latest?.status !== 'scheduled') return;
                    const paused = await campaignService.update(campaign.id!, {
                        status: 'paused',
                        pausedAt: new Date(),
                        failureReason: GUEST_LIMIT_REASON,
                    });
                    if (typeof window !== 'undefined' && session.current() && paused?.status === 'paused' &&
                        paused.failureReason === GUEST_LIMIT_REASON) {
                        window.dispatchEvent(new CustomEvent(GUEST_BULK_CAMPAIGN_PAUSED, { detail: id }));
                    }
                    return;
                }

                const resumedAt = new Date();
                recover = localClaimRecovery(id, resumedAt);
                run = new CampaignRun(id, session);
                const claimed = await run.claim(row => row.status === 'scheduled' ? {
                    resumedAt, ...(admission.charged ? { guestChargedOn: admission.chargedOn } : {}),
                } : null);
                if (!session.current() || !claimed) return;
                // Send messages using SendCampaignMessage service
                const sender = createSendCampaignMessage(
                    claimed,
                    campaign.messageDelay || 30000,
                    (status: any) => {
                        // Update progress using the service's callback
                        debugLogger.log(`Campaign ${campaign.name} progress:`, status);
                    },
                    session,
                    run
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
            } finally {
                run?.end();
                if (recover && !session.current()) await recover();
            }
    }
}

export default ScheduledCampaignManager;

// Static methods for easier usage
export const createScheduledCampaignManager = (frequency: number = 10000) => {
    return new ScheduledCampaignManager(frequency);
};
