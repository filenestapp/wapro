import type { CampaignContactRecord, DbCampaign } from "../types/whatsapp";
import { lacksFiles } from './campaignMedia';
import { cannotResumeCsv, CSV_RECOVERY_BLOCKED } from './csvCampaignRecovery';
import type { DispatchSession } from './bulkDispatchSession';
import { campaignParts, CampaignRun, notSent, RunEnded, type SendAnswer, type SendOutcome } from './campaignRun';
import { countUnconfirmed, csvRowsOf, hasWaiting, isOffline, resultAt, WHATSAPP_NOT_ANSWERING } from './campaignResults';
import { t } from '../utils/translation';
import { getRecipientSafetyFlags } from '../pages/BulkMessage/utils/recipientSafety';
import { debugLogger } from '../utils/debug';
import { shownError } from '../utils/failureText';
import { convertContactIdToKey, convertUrlToBase64 } from "../utils/common";
import { parseContent, replacePlaceholders } from "../utils/functions";
import { campaignService } from "./campaignService";
import { watchCampaignDeletion } from "./deletedCampaign";
import { contactService } from "./contactService";
import { otherContact, withDetailsOf } from "../utils/contactPairs";
import whatsappService from "./whatsapp";
import messageIndexService from "./messageIndexService";

import {
    MIN_MESSAGE_DELAY_SECONDS,
    MAX_DELAY_JITTER_SECONDS,
    DELAY_JITTER_RATIO,
    BATCH_REST_SIZE,
    BATCH_REST_SECONDS,
} from "./campaignPacing";
const FAILURE_RATE_SAMPLE_SIZE = 10;
const FAILURE_RATE_PAUSE_THRESHOLD = 0.4;

class SendCampaignMessage {
    private campaign: DbCampaign;
    private isPaused: boolean = false;
    private isDeleted: boolean = false;
    private wasDeleted: () => Promise<boolean>;
    private contactCount: number = 0;
    private textMessageCount: number = 0;
    private sendTotalCount: number = 0;
    private sentCount: number = 0;
    private successCount: number = 0;
    private errorCount: number = 0;
    private messageCount: number = 0;
    private listConfig: any = {
        buttonText: '',
        title: '',
        description: '',
        footer: '',
        sections: [{
            title: '',
            rows: [{ title: '', description: '', rowId: '' }]
        }]
    };
    private messageDelay: number = 3;

    private progressCallback: any = null;
    private starting?: Promise<DbCampaign>;

    // Throttled progress callback
    private lastProgressTime: number = 0;
    private static readonly PROGRESS_THROTTLE_MS = 500;

    // Event message configuration
    private eventConfig: any = {
        name: '',
        description: '',
        startTime: '',
        endTime: '',
        location: {
            name: '',
            degreesLatitude: 0,
            degreesLongitude: 0
        },
        callType: ''
    };
    constructor(
        campaign: DbCampaign,
        messageDelay: number,
        progressCallback: any,
        private readonly dispatchSession?: DispatchSession,
        /** The run that has claimed the campaign already. */
        private run?: CampaignRun
    ) {
        this.campaign = campaign;
        this.wasDeleted = watchCampaignDeletion(campaign);
        this.messageDelay = Math.max(Number(messageDelay) || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS);
        this.contactCount = this.campaign.contactIds.length;

        // Structured content (text/list/event/random text) is one send unit, and so is each file.
        const { text, media } = campaignParts(this.campaign);
        this.textMessageCount = text;
        this.messageCount = text + media;
        // CSV dispatch sends one configured payload per row, including repeated recipients.
        this.sendTotalCount = csvRowsOf(this.campaign) ? this.contactCount : this.contactCount * this.messageCount;
        this.successCount = this.campaign.successCount || 0;
        this.errorCount = this.campaign.failedCount || 0;
        this.sentCount = this.successCount + this.errorCount;
        this.progressCallback = progressCallback;
    }

    public getSendStatus() {
        return {
            sentCount: this.sentCount,
            successCount: this.successCount,
            errorCount: this.errorCount,
            total: this.sendTotalCount,
            campaign: this.campaign
        }
    }

    public async pause(): Promise<DbCampaign> {
        this.dispatchSession?.assertCurrent();
        this.isPaused = true;
        this.lastProgressTime = 0; // Ensure progress callback fires on pause
        // While the run takes the campaign over, it is nobody's.
        await this.starting?.catch(() => {});
        try {
            this.show(await this.setStatus({ status: 'paused', pausedAt: new Date() }));
        } catch (error) {
            if (!(error instanceof RunEnded)) throw error;
            if (!error.campaign) return this.stopDeleted();
            this.show(error.campaign);
        }
        return this.campaign;
    }

    /** Changes the status, if the campaign is still sent by this run, or has not changed before a run starts. */
    private async setStatus(patch: Partial<DbCampaign>): Promise<DbCampaign> {
        if (this.run) return this.run.change(patch);
        let isSame = false;
        const campaign = await campaignService.change(this.campaign.id!, row => {
            isSame = row.status === this.campaign.status;
            return isSame ? patch : null;
        });
        if (!isSame) throw new RunEnded(campaign);
        return campaign!;
    }

    private show(campaign: DbCampaign): void {
        this.campaign = campaign;
        this.successCount = campaign.successCount || 0;
        this.errorCount = campaign.failedCount || 0;
        this.sentCount = Math.min(this.successCount + this.errorCount, this.sendTotalCount);
    }

    public async resume(): Promise<DbCampaign> {
        this.isPaused = false;
        this.dispatchSession?.assertCurrent();
        if (cannotResumeCsv(this.campaign)) return this.process();
        if (this.campaign.status === 'paused') {
            // Save current progress and resume
            const updatedCampaign = await campaignService.updateCampaign(this.campaign.id!, {
                status: 'running',
                resumedAt: new Date(),
                pausedAt: null
            });
            if (!updatedCampaign) return this.stopDeleted();
            this.campaign = updatedCampaign;
        }
        return this.process();
    }

    // public async convertUrlToBase64(url: string) {
    //     try {
    //         const response = await fetch(url);
    //         const blob = await response.blob();
    //         return new Promise((resolve, reject) => {
    //             const reader = new FileReader();
    //             reader.onload = () => resolve(reader.result);
    //             reader.onerror = reject;
    //             reader.readAsDataURL(blob);
    //         });
    //     } catch (error) {
    //         debugLogger.error('Failed to convert URL to base64:', error);
    //         throw new Error(`Failed to fetch media from URL: ${url}`);
    //     }
    // };

    // Helper function to prepare media data for WhatsApp
    public async prepareMediaForWhatsApp(media: any) {
        if (!media) return null;
        if (media.data && media.data.startsWith('data:')) {
            return media;
        }

        if (media.data && media.data.startsWith('http')) {
            const base64Data = await convertUrlToBase64(media.data);
            return {
                ...media,
                data: base64Data,
                isConverted: true
            };
        }

        throw new Error('Invalid media data: cannot prepare for WhatsApp');
    };

    public async sendWhatsAppMessage(contactId: string, message: string, type = 'text', media: any = null, row?: CampaignContactRecord,
        beforeRequest: () => Promise<void> = async () => this.dispatchSession?.assertCurrent()) {
        try {

            const saved = await contactService.get(contactId);
            const other = saved && otherContact(contactId, await contactService.list());
            this.dispatchSession?.assertCurrent();
            const stored = saved && withDetailsOf(saved, other || undefined);
            const contact = stored && row?.placeholders ? {
                ...stored,
                contactInfo: {
                    ...stored.contactInfo,
                    name: row.placeholders.name || stored.contactInfo?.name || contactId.split('@')[0],
                },
                customData: { ...stored.customData, placeholders: row.placeholders },
            } : stored;
            const blockReason = this.getContactBlockReason(contact) || (other && this.getContactBlockReason(other));
            if (blockReason) {
                throw new Error(blockReason);
            }
            if (type === 'list' && this.listConfig) {
                // Send list message using SEND_LIST_MESSAGE
                const sections = Array.isArray(this.listConfig.sections) ? this.listConfig.sections : [];
                const hasValidRow = sections.some((section: any) =>
                    Array.isArray(section.rows) && section.rows.some((row: any) => row.title?.trim())
                );
                if (!this.listConfig || !this.listConfig.buttonText || !this.listConfig.description || !hasValidRow) {
                    throw new Error('List config is empty');
                }
                const listOptions = {
                    buttonText: this.listConfig.buttonText,
                    description: replacePlaceholders(this.listConfig.description, contact!),
                    title: replacePlaceholders(this.listConfig.title || '', contact!),
                    footer: replacePlaceholders(this.listConfig.footer || '', contact!),
                    sections: sections.map((section: any) => ({
                        title: replacePlaceholders(section.title || '', contact!),
                        rows: (section.rows || [])
                            .filter((row: any) => row.title?.trim())
                            .map((row: any) => ({
                                rowId: row.rowId || row.title,
                                title: replacePlaceholders(row.title || '', contact!),
                                description: replacePlaceholders(row.description || '', contact!)
                            }))
                    }))
                };

                await beforeRequest();
                const result = await whatsappService.request('SEND_LIST_MESSAGE', {
                    contactId: contactId,
                    listConfig: listOptions
                });

                if (!result) {
                    throw notSent(`Failed to send list message to ${contact?.contactInfo?.name || contactId}`);
                }
                return result;
            } else if (type === 'event' && this.eventConfig) {
                // Send event message using SEND_EVENT_MESSAGE
                if (!this.eventConfig || !this.eventConfig.name || !this.eventConfig.description || !this.eventConfig.startTime) {
                    throw new Error('Event config is empty');
                }
                let eventOptions = {
                    name: replacePlaceholders(this.eventConfig.name, contact!),
                    description: replacePlaceholders(this.eventConfig.description, contact!),
                    startTime: this.eventConfig.startTime ? Math.floor(new Date(this.eventConfig.startTime).getTime() / 1000) : 0,
                    endTime: this.eventConfig.endTime ? Math.floor(new Date(this.eventConfig.endTime).getTime() / 1000) : undefined,
                    location: {
                        degreesLatitude: 0,
                        degreesLongitude: 0,
                        name: ''
                    },
                    callType: ''
                };

                // Add location if provided
                if (this.eventConfig.location && (this.eventConfig.location.name || (this.eventConfig.location.degreesLatitude && this.eventConfig.location.degreesLongitude))) {
                    eventOptions.location = {
                        degreesLatitude: this.eventConfig.location.degreesLatitude ? parseFloat(this.eventConfig.location.degreesLatitude) : 0,
                        degreesLongitude: this.eventConfig.location.degreesLongitude ? parseFloat(this.eventConfig.location.degreesLongitude) : 0,
                        name: this.eventConfig.location.name ? replacePlaceholders(this.eventConfig.location.name, contact!) : ''
                    };
                }

                // Add callType if provided
                if (this.eventConfig.callType) {
                    eventOptions.callType = this.eventConfig.callType;
                }

                await beforeRequest();
                const result = await whatsappService.request('SEND_EVENT_MESSAGE', {
                    contactId: contactId,
                    options: eventOptions
                });

                if (!result) {
                    throw notSent(`Failed to send event message to ${contact?.contactInfo?.name || contactId}`);
                }
                return result;
            } else if (type === 'media' && media) {
                // Prepare media data for WhatsApp (convert URLs to base64 if needed)
                if (!media) {
                    throw new Error('Media is empty');
                }
                const preparedMedia = await this.prepareMediaForWhatsApp(media);

                // Handle caption variations
                let captionText = message;
                if (preparedMedia.caption) {
                    if (typeof preparedMedia.caption === 'string') {
                        // Legacy format: caption is a string
                        captionText = preparedMedia.caption;
                    } else if (typeof preparedMedia.caption === 'object') {
                        if (preparedMedia.caption.type === 'single') {
                            // Single mode: extract value from array or use directly
                            const captionValue = preparedMedia.caption.value;
                            if (Array.isArray(captionValue)) {
                                // Value is array format: [["text", "", ""]]
                                captionText = captionValue[0]?.[0] || '';
                            } else {
                                // Value is direct string
                                captionText = captionValue || '';
                            }
                        } else if (preparedMedia.caption.type === 'random') {
                            // Random mode: select random variation
                            const variations = preparedMedia.caption.value || [];
                            const randomIndex = Math.floor(Math.random() * variations.length);
                            captionText = variations[randomIndex] || '';
                        }
                    }
                }

                // Send file message using SEND_FILE_MESSAGE
                await beforeRequest();
                const result = await whatsappService.request('SEND_FILE_MESSAGE', {
                    contactId: contactId,
                    file: preparedMedia,
                    caption: replacePlaceholders(captionText, contact!)
                });

                if (!result) {
                    throw notSent(`Failed to send file message to ${contact?.contactInfo?.name || contactId}`);
                }
                return result;
            } else {
                // Send text message using SEND_MESSAGE
                if (!message) {
                    throw new Error('Message is empty');
                }
                await beforeRequest();
                const result = await whatsappService.request('SEND_MESSAGE', {
                    contactId: contactId,
                    message: replacePlaceholders(message, contact!)
                });

                if (!result) {
                    throw notSent(`Failed to send text message to ${contact?.contactInfo?.name || contactId}`);
                }
                return result;
            }
        } catch (error) {
            debugLogger.error(`Failed to send message:`, error);
            throw error;
        }
    };

    private getContactBlockReason(contact: any): string {
        if (!contact) return 'Contact not found';
        if (contact.contactInfo?.spam) return 'Skipped contact marked as spam';
        if (getRecipientSafetyFlags(contact).isHardBlocked) return 'Skipped blocked contact';
        return '';
    }

    /** The campaign no longer exists, so nothing is stored. The page shows why it stopped. */
    private stopDeleted(): DbCampaign {
        if (!this.isDeleted) {
            this.isDeleted = true;
            this.campaign = { ...this.campaign, status: 'failed', failureReason: t('campaignDeletedStopped') };
            this.lastProgressTime = 0;
            this.throttledProgressCallback();
        }
        return this.campaign;
    }

    /** Whether the campaign was deleted, on this device or in the cloud. */
    private async checkDeleted(): Promise<boolean> {
        if (this.isDeleted) return true;
        const deleted = await this.wasDeleted();
        this.dispatchSession?.assertCurrent();
        if (deleted) this.stopDeleted();
        return deleted;
    }

    /**
     * Throttled progress callback - fires at most once every PROGRESS_THROTTLE_MS
     */
    private throttledProgressCallback(): void {
        const now = Date.now();
        if (now - this.lastProgressTime >= SendCampaignMessage.PROGRESS_THROTTLE_MS) {
            this.lastProgressTime = now;
            this.progressCallback?.(this.getSendStatus());
        }
    }

    public async checkPause(): Promise<boolean> {
        if (await this.checkDeleted()) return true;
        return this.isPaused;
    }

    public async makeDelay(): Promise<void> {
        if (this.messageDelay > 0 && this.contactCount > 0 && this.sentCount < this.sendTotalCount) {
            const baseDelayMs = this.messageDelay * 1000;
            const jitterSeconds = Math.min(this.messageDelay * DELAY_JITTER_RATIO, MAX_DELAY_JITTER_SECONDS);
            const jitterMs = Math.floor(Math.random() * jitterSeconds * 1000);
            await new Promise(resolve => setTimeout(resolve, baseDelayMs + jitterMs));

            if (this.sentCount > 0 && this.sentCount % BATCH_REST_SIZE === 0 && this.sentCount < this.sendTotalCount) {
                debugLogger.log('[SendCampaign] Taking batch rest before continuing', {
                    sentCount: this.sentCount,
                    batchRestSeconds: BATCH_REST_SECONDS
                });
                await new Promise(resolve => setTimeout(resolve, BATCH_REST_SECONDS * 1000));
            }
        }
    }

    private async pauseIfOffline(): Promise<boolean> {
        return isOffline() && this.pauseBecause(this.run!.offlineReason);
    }

    private async pauseForSafetyIfNeeded(): Promise<boolean> {
        if (!hasWaiting(this.campaign)) return false;
        if (this.run!.isUnanswered) return this.pauseBecause(WHATSAPP_NOT_ANSWERING);
        // Without an answer it is not known whether a message failed.
        const failed = this.errorCount - countUnconfirmed(this.campaign);
        const attempted = this.successCount + failed;
        if (attempted < FAILURE_RATE_SAMPLE_SIZE || failed / attempted < FAILURE_RATE_PAUSE_THRESHOLD) return false;

        debugLogger.warn('[SendCampaign] Safety pause triggered', { successCount: this.successCount, failed, attempted });
        const reason = `Paused automatically because failure rate reached ${Math.round((failed / attempted) * 100)}% after ${attempted} attempts`;
        return this.pauseBecause(reason);
    }

    private async pauseBecause(failureReason: string): Promise<true> {
        this.show(await this.setStatus({ status: 'paused', pausedAt: new Date(), failureReason }));
        // Only now, or the page would not hear about another end of the campaign.
        this.isPaused = true;
        this.lastProgressTime = 0;
        this.throttledProgressCallback();
        return true;
    }

    // A contact-keyed map collapses repeated phone numbers and discards CSV
    // values. Resume using the saved records and never re-roll random text.
    private async resumeCsv(rows: CampaignContactRecord[]): Promise<DbCampaign> {
        const valid = rows.filter(row => row.contactId);
        if (rows.length !== this.contactCount || valid.length !== this.contactCount ||
            valid.some((row, i) => row.contactId !== this.campaign.contactIds[i])) {
            throw new Error('CSV rows do not match campaign recipients');
        }
        const parsed = parseContent(this.campaign.messageContent || '');
        // Old CSV records have no type discriminator. Never drop a stored
        // attachment and silently deliver just its caption.
        const attachments = this.campaign.messageMedia;
        const legacyMedia = !valid[0]?.csvMessageType && attachments?.length;
        if (legacyMedia && (attachments.length !== 1 || parsed.type !== 'text')) {
            throw new Error('Ambiguous legacy CSV attachment');
        }
        const kind = valid[0]?.csvMessageType || (legacyMedia ? 'media' : parsed.type);
        if (!valid.length || valid.some(row => !row.placeholders || row.csvMessageType !== valid[0]?.csvMessageType)) {
            throw new Error('Missing or inconsistent CSV row data');
        }
        if (!['list', 'event', 'media', 'random-text', 'text'].includes(kind) ||
            ((kind === 'list' || kind === 'event') && kind !== parsed.type)) {
            throw new Error('Unsupported CSV message format');
        }
        if (kind === 'list') this.listConfig = parsed.content;
        if (kind === 'event') this.eventConfig = parsed.content;
        for (const [index, row] of rows.entries()) {
            if (!row.contactId || row.status !== 'pending') continue;
            this.dispatchSession?.assertCurrent();
            if (await this.checkPause() || await this.pauseIfOffline()) return this.campaign;
            const outcome = await this.run!.send({ index }, async take => {
                const text = row.messageContent ?? this.campaign.messageContent ?? '';
                const media = kind === 'media' ? this.campaign.messageMedia?.[0] : null;
                if (kind === 'media' && !media) throw new Error('Missing CSV attachment');
                if (kind === 'random-text' && !row.messageContent) throw new Error('Missing CSV variant');
                return this.sendWhatsAppMessage(row.contactId, text, kind === 'random-text' ? 'text' : kind, media, row, take);
            });
            if (await this.afterSend(outcome)) return this.campaign;
            await this.run!.publish();
        }
        return this.complete();
    }

    /** Shows the result of a message and waits before the next one. Returns whether the campaign was paused. */
    private async afterSend(outcome: SendOutcome): Promise<boolean> {
        this.show(outcome.campaign);
        this.throttledProgressCallback();
        if (outcome.result === 'taken') return false;
        // Paused or cancelled meanwhile. The next step notices it.
        if (this.campaign.status !== 'running') return false;
        if (await this.pauseForSafetyIfNeeded()) return true;
        await this.makeDelay();
        return false;
    }

    private async complete(): Promise<DbCampaign> {
        this.show(await this.setStatus({ status: 'completed', completedAt: new Date() }));
        this.lastProgressTime = 0; // The last callback always fires.
        this.throttledProgressCallback();
        return this.campaign;
    }

    /** The content of the campaign as the arguments of sendWhatsAppMessage. Random text is chosen anew for each message. */
    private textMessage(): [message: string, type: string] {
        const { type, content } = parseContent(this.campaign.messageContent!);
        if (type === 'list') {
            this.listConfig = content;
            return ['', type];
        }
        if (type === 'event') {
            this.eventConfig = content;
            return ['', type];
        }
        return [type === 'random-text' ? randomOf(content) : content, 'text'];
    }

    private async fileMessage(media: any): Promise<[message: string, media: any]> {
        const file = await this.prepareMediaForWhatsApp(media);
        const { caption } = file;
        let message = '';
        if (typeof caption === 'string') message = caption; // Legacy format
        else if (caption?.type === 'random' && Array.isArray(caption.value)) message = randomOf(caption.value);
        else if (caption) message = caption.value || '';
        if (!message && this.textMessageCount > 0) {
            const { type, content } = parseContent(this.campaign.messageContent!);
            if (type === 'random-text') message = randomOf(content);
        }
        return [message, file];
    }

    private noteMessage(answer: SendAnswer | undefined, contactId: string, messageIndex: number, mediaIndex?: number): void {
        if (!answer?.id) return;
        // For read receipts. Nothing waits for it.
        messageIndexService.addEntry({
            messageId: answer.id, campaignId: this.campaign.id!, contactId, messageIndex, mediaIndex, timestamp: Date.now()
        }).catch(err => debugLogger.error('[SendCampaign] Failed to add message to index:', err));
    }

    private async sendToContacts(): Promise<DbCampaign> {
        for (const contactId of this.campaign.contactIds) {
            const key = convertContactIdToKey(contactId);
            for (let index = 0; index < this.messageCount; index++) {
                // Only what waits. A message that failed is not sent again when the campaign is resumed.
                if (resultAt(this.campaign, { key, index })?.status !== 'pending') continue;
                this.dispatchSession?.assertCurrent();
                if (await this.checkPause() || await this.pauseIfOffline()) return this.campaign;

                const mediaIndex = index - this.textMessageCount;
                const outcome = await this.run!.send({ key, index }, async take => {
                    if (mediaIndex < 0) {
                        const [message, type] = this.textMessage();
                        return this.sendWhatsAppMessage(contactId, message, type, null, undefined, take);
                    }
                    const [caption, file] = await this.fileMessage(this.campaign.messageMedia![mediaIndex]);
                    return this.sendWhatsAppMessage(contactId, caption, 'media', file, undefined, take);
                });
                if (outcome.result === 'success') this.noteMessage(outcome.answer, contactId, index, mediaIndex < 0 ? undefined : mediaIndex);
                if (await this.afterSend(outcome)) return this.campaign;
            }
            await this.run!.publish();
        }
        return this.complete();
    }

    public async process(): Promise<DbCampaign> {
        try {
            this.dispatchSession?.assertCurrent();
            if (cannotResumeCsv(this.campaign)) {
                this.show(await this.setStatus({ status: 'failed', failureReason: CSV_RECOVERY_BLOCKED }));
                this.throttledProgressCallback();
                return this.campaign;
            }
            const isCsv = csvRowsOf(this.campaign) !== null;
            if (!isCsv) {
                // Not only the text, without the file.
                if (lacksFiles(this.campaign)) throw shownError(t('campaignFilesElsewhere'));
                if (this.messageCount <= 0) throw new Error('Campaign has no sendable content');
            }
            this.run ??= new CampaignRun(this.campaign.id!, this.dispatchSession);
            this.starting = this.run.start();
            this.show(await this.starting);
            return isCsv ? await this.resumeCsv(csvRowsOf(this.campaign)!) : await this.sendToContacts();
        } catch (error: any) {
            if (error instanceof RunEnded) return this.stopEnded(error.campaign);
            if (this.dispatchSession && !this.dispatchSession.current()) throw error;
            this.lastProgressTime = 0; // Reset throttle for error callback
            try {
                this.show(await this.setStatus({
                    status: 'failed',
                    failedAt: new Date(),
                    failureReason: error?.message || JSON.stringify(error)
                }));
            } catch (ended) {
                if (ended instanceof RunEnded) return this.stopEnded(ended.campaign);
                throw ended;
            }
            this.throttledProgressCallback();
            return this.campaign;
        } finally {
            // Also when it was paused during the last message.
            await this.run?.publish().catch(error => debugLogger.warn('Failed to upload the last results:', error));
            this.run?.end();
        }
    }

    /** Somebody else paused, cancelled or deleted the campaign, or another run sends it now. */
    private stopEnded(campaign: DbCampaign | null): DbCampaign {
        if (!campaign) return this.stopDeleted();
        // For this run it is paused. Another one goes on with it.
        this.show(campaign.status === 'running' ? { ...campaign, status: 'paused' } : campaign);
        if (!this.isPaused) {
            this.lastProgressTime = 0;
            this.throttledProgressCallback();
        }
        return this.campaign;
    }
}

const randomOf = (texts: string[]): string => {
    const valid = texts.filter(text => text.trim());
    return valid[Math.floor(Math.random() * valid.length)] ?? '';
};

export default SendCampaignMessage;

// Static methods for easier usage
export const createSendCampaignMessage = (
    campaign: DbCampaign,
    messageDelay: number = 3,
    progressCallback?: any,
    dispatchSession?: DispatchSession,
    run?: CampaignRun
) => {
    return new SendCampaignMessage(campaign, messageDelay, progressCallback, dispatchSession, run);
};
