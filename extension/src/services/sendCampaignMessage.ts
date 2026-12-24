import type { CampaignContactRecord, DbCampaign } from "../types/whatsapp";
import { lacksFiles } from './campaignMedia';
import { cannotResumeCsv, CSV_RECOVERY_BLOCKED } from './csvCampaignRecovery';
import { checkpointCsvAttempt, type DispatchSession } from './bulkDispatchSession';
import { t } from '../utils/translation';
import { getRecipientSafetyFlags } from '../pages/BulkMessage/utils/recipientSafety';
import { debugLogger } from '../utils/debug';
import { convertArrayToMapFormat, convertContactIdToKey, convertUrlToBase64 } from "../utils/common";
import { parseContent, replacePlaceholders } from "../utils/functions";
import { campaignService } from "./campaignService";
import { watchCampaignDeletion } from "./deletedCampaign";
import { contactService } from "./contactService";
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
    private startIndex: number = 0;
    private startSubIndex: number = 0;
    private contactCount: number = 0;
    private textMessageCount: number = 0;
    private mediaMessageCount: number = 0;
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

    // Batched DB write state
    private pendingContactResults: any = null;
    private dirtyContactCount: number = 0;
    private static readonly DB_FLUSH_INTERVAL = 5; // Flush every 5 contacts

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
        private readonly dispatchSession?: DispatchSession
    ) {
        this.campaign = campaign;
        this.wasDeleted = watchCampaignDeletion(campaign);
        this.messageDelay = Math.max(Number(messageDelay) || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS);
        this.contactCount = this.campaign.contactIds.length;

        // Structured content (text/list/event/random text) is one send unit.
        // Media-only campaigns use messageMedia as the send units.
        let hasContentMessage = false;
        if (this.campaign.messageContent?.trim()) {
            const { type: messageType } = parseContent(this.campaign.messageContent);
            hasContentMessage = messageType !== 'media';
        }

        this.textMessageCount = hasContentMessage ? 1 : 0;
        this.mediaMessageCount = this.campaign.messageMedia?.length || 0;
        this.messageCount = this.textMessageCount + this.mediaMessageCount;
        this.sendTotalCount = this.contactCount * this.messageCount;
        this.successCount = this.campaign.successCount || 0;
        this.errorCount = this.campaign.failedCount || 0;
        this.sentCount = this.successCount + this.errorCount;
        this.startIndex = this.messageCount > 0 ? Math.floor(this.sentCount / this.messageCount) : 0;
        this.startSubIndex = this.messageCount > 0 ? this.sentCount % this.messageCount : 0;
        if (this.csvRows()) {
            // CSV dispatch sends one configured payload per row, including
            // repeated recipients. A content/media count is not a row cursor.
            this.sendTotalCount = this.contactCount;
        }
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
        // Flush pending DB writes before pausing
        await this.flushDBWrite(true);
        this.lastProgressTime = 0; // Ensure progress callback fires on pause
        if (this.campaign.status !== 'paused') {
            // Save current progress and pause
            const updatedCampaign = await campaignService.updateCampaign(this.campaign.id!, {
                status: 'paused',
                pausedAt: new Date()
            });
            if (!updatedCampaign) return this.stopDeleted();
            this.campaign = updatedCampaign;
        }
        return this.campaign;
    }

    public async resume(): Promise<DbCampaign> {
        this.isPaused = false;
        this.dispatchSession?.assertCurrent();
        if (cannotResumeCsv(this.campaign)) return this.process();
        if (this.campaign.status === 'paused') {
            // Save current progress and resume
            const updatedCampaign = await campaignService.updateCampaign(this.campaign.id!, {
                status: 'running',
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

    public async sendWhatsAppMessage(contactId: string, message: string, type = 'text', media: any = null, row?: CampaignContactRecord) {
        try {

            const stored = await contactService.get(contactId);
            this.dispatchSession?.assertCurrent();
            const contact = stored && row?.placeholders ? {
                ...stored,
                contactInfo: {
                    ...stored.contactInfo,
                    name: row.placeholders.name || stored.contactInfo?.name || contactId.split('@')[0],
                },
                customData: { ...stored.customData, placeholders: row.placeholders },
            } : stored;
            const blockReason = this.getContactBlockReason(contact);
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

                this.dispatchSession?.assertCurrent();
                const result = await whatsappService.request('SEND_LIST_MESSAGE', {
                    contactId: contactId,
                    listConfig: listOptions
                });

                if (!result) {
                    throw new Error(`Failed to send list message to ${contact?.contactInfo?.name || contactId}`);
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

                this.dispatchSession?.assertCurrent();
                const result = await whatsappService.request('SEND_EVENT_MESSAGE', {
                    contactId: contactId,
                    options: eventOptions
                });

                if (!result) {
                    throw new Error(`Failed to send event message to ${contact?.contactInfo?.name || contactId}`);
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
                this.dispatchSession?.assertCurrent();
                const result = await whatsappService.request('SEND_FILE_MESSAGE', {
                    contactId: contactId,
                    file: preparedMedia,
                    caption: replacePlaceholders(captionText, contact!)
                });

                if (!result) {
                    throw new Error(`Failed to send file message to ${contact?.contactInfo?.name || contactId}`);
                }
                return result;
            } else {
                // Send text message using SEND_MESSAGE
                if (!message) {
                    throw new Error('Message is empty');
                }
                this.dispatchSession?.assertCurrent();
                const result = await whatsappService.request('SEND_MESSAGE', {
                    contactId: contactId,
                    message: replacePlaceholders(message, contact!)
                });

                if (!result) {
                    throw new Error(`Failed to send text message to ${contact?.contactInfo?.name || contactId}`);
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

    public async updateCampaign(payload: any): Promise<DbCampaign> {
        this.dispatchSession?.assertCurrent();
        let updatedCampaign = await campaignService.get(this.campaign.id!);
        this.dispatchSession?.assertCurrent();
        if (updatedCampaign && ['completed', 'cancelled'].includes(updatedCampaign.status)) {
            return updatedCampaign;
        } else {
            updatedCampaign = await campaignService.updateCampaign(this.campaign.id!, payload);
        }
        this.dispatchSession?.assertCurrent();
        if (!updatedCampaign) return this.stopDeleted();
        this.campaign = updatedCampaign;
        this.throttledProgressCallback();
        return updatedCampaign;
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
     * Mark contact results as dirty (modified in memory).
     * Call flushDBWrite() to actually persist to IndexedDB.
     */
    private markDirty(contactResults: any): void {
        this.pendingContactResults = contactResults;
        this.dirtyContactCount++;
    }

    /**
     * Flush pending contact results to IndexedDB if enough contacts have been processed
     * or if forced (pause/complete/error).
     */
    private async flushDBWrite(force: boolean = false): Promise<void> {
        if (!this.pendingContactResults) return;
        if (!force && this.dirtyContactCount < SendCampaignMessage.DB_FLUSH_INTERVAL) return;

        await this.updateCampaign({
            contactResults: this.pendingContactResults,
            successCount: this.successCount,
            failedCount: this.errorCount
        });
        this.dirtyContactCount = 0;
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
        if (this.isPaused) {
            // Save current progress and pause
            if (this.campaign.status !== 'paused') {
                const updatedCampaign = await this.updateCampaign({
                    status: 'paused',
                    pausedAt: new Date()
                });
                this.campaign = updatedCampaign!;
                return true;
            }
        }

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

    private shouldPauseForSafety(): boolean {
        const attemptedCount = this.successCount + this.errorCount;
        if (attemptedCount < FAILURE_RATE_SAMPLE_SIZE) return false;
        return this.errorCount / attemptedCount >= FAILURE_RATE_PAUSE_THRESHOLD;
    }

    private async pauseForSafetyIfNeeded(contactResults: any): Promise<boolean> {
        if (!this.shouldPauseForSafety()) return false;

        const attemptedCount = this.successCount + this.errorCount;
        const reason = `Paused automatically because failure rate reached ${Math.round((this.errorCount / attemptedCount) * 100)}% after ${attemptedCount} attempts`;
        debugLogger.warn('[SendCampaign] Safety pause triggered', {
            successCount: this.successCount,
            errorCount: this.errorCount,
            attemptedCount
        });

        this.isPaused = true;
        this.lastProgressTime = 0;
        this.campaign = await this.updateCampaign({
            status: 'paused',
            pausedAt: new Date(),
            failureReason: reason,
            contactResults,
            successCount: this.successCount,
            failedCount: this.errorCount
        });
        return true;
    }

    private csvRows(): CampaignContactRecord[] | null {
        const rows = this.campaign.contactResults;
        if (!Array.isArray(rows)) return null;
        return rows.some(row => row?.placeholders != null || row?.csvMessageType) ? rows : null;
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
        this.successCount = rows.filter(row => row.status === 'success' || row.status === 'sent').length;
        this.errorCount = rows.filter(row => row.status === 'failed').length;
        this.sentCount = this.successCount + this.errorCount;
        for (const [index, row] of rows.entries()) {
            if (!row.contactId || row.status !== 'pending') continue;
            this.dispatchSession?.assertCurrent();
            if (await this.checkPause()) return this.campaign;
            await checkpointCsvAttempt(rows, index, t('csvUnconfirmed'),
                contactResults => this.updateCampaign({ contactResults }));
            this.dispatchSession?.assertCurrent();
            if (await this.checkPause()) return this.campaign;
            try {
                const text = row.messageContent ?? this.campaign.messageContent ?? '';
                const media = kind === 'media' ? this.campaign.messageMedia?.[0] : null;
                if (kind === 'media' && !media) throw new Error('Missing CSV attachment');
                if (kind === 'random-text' && !row.messageContent) throw new Error('Missing CSV variant');
                const result = await this.sendWhatsAppMessage(row.contactId, text,
                    kind === 'random-text' ? 'text' : kind, media, row);
                if (result?.messageSendResult !== 'OK') throw new Error('CSV delivery failed');
                row.status = 'success';
                row.messageId = result.id;
                row.sentAt = new Date();
                row.error = undefined;
                this.successCount++;
            } catch (error) {
                this.dispatchSession?.assertCurrent();
                row.status = 'failed';
                row.error = error instanceof Error ? error.message : 'CSV delivery failed';
                this.errorCount++;
            }
            this.sentCount++;
            const saved = await this.updateCampaign({ contactResults: rows, successCount: this.successCount, failedCount: this.errorCount });
            if (saved.status === 'cancelled' || saved.status === 'completed' || saved.status === 'paused') return saved;
            if (await this.pauseForSafetyIfNeeded(rows)) return this.campaign;
            if (this.sentCount < this.sendTotalCount) await this.makeDelay();
        }
        this.lastProgressTime = 0;
        return this.updateCampaign({ status: 'completed', completedAt: new Date(), contactResults: rows,
            successCount: this.successCount, failedCount: this.errorCount });
    }

    public async process(): Promise<DbCampaign> {
        try {
            this.dispatchSession?.assertCurrent();
            if (cannotResumeCsv(this.campaign)) {
                return await this.updateCampaign({ status: 'failed', failureReason: CSV_RECOVERY_BLOCKED });
            }
            const rows = this.csvRows();
            if (rows) return await this.resumeCsv(rows);
            // Not only the text, without the file.
            if (lacksFiles(this.campaign)) throw new Error(t('campaignFilesElsewhere'));
            if (this.messageCount <= 0) {
                throw new Error('Campaign has no sendable content');
            }
            // setSendingProgress({ sent: sentCount, total: sendTotalCount });
            let contactResults = convertArrayToMapFormat(this.campaign.contactResults!, this.messageCount, this.mediaMessageCount);
            // Send messages to each contact
            for (let i = this.startIndex; i < this.contactCount; i++) {
                // Check for pause request
                // if (this.isPaused) {
                //     // Save current progress and pause
                //     if (this.campaign.status !== 'paused') {
                //         return await this.updateCampaign({
                //             status: 'paused',
                //             pausedAt: new Date()
                //         });
                //     }
                //     return this.campaign;
                // }
                if (await this.checkPause()) {
                    return this.campaign;
                }

                this.dispatchSession?.assertCurrent();
                const contactId = this.campaign.contactIds[i];
                const contactKey = convertContactIdToKey(contactId);
                const { type: currentMessageType, content: currentMessageContent } = parseContent(this.campaign.messageContent!);
                let currentRandomTexts;
                let isCurrentRandomTextMode = false;
                if (currentMessageType === 'list') {
                    this.listConfig = currentMessageContent;
                } else if (currentMessageType === 'event') {
                    this.eventConfig = currentMessageContent;
                } else if (currentMessageType === 'random-text') {
                    currentRandomTexts = currentMessageContent;
                    isCurrentRandomTextMode = true;
                }
                try {
                    let messageSendResult;
                    let startIdx = 0;
                    if (this.campaign.messageContent?.trim()) {
                        if (await this.checkPause()) {
                            return this.campaign;
                        }
                        startIdx = 1;
                        const orignStatus = contactResults[contactKey][0]?.status;
                        if (orignStatus !== 'success') { 
                            if (currentMessageType === 'event') {
                                // Send event message
                                messageSendResult = await this.sendWhatsAppMessage(contactId, '', 'event', null);
                            } else if (currentMessageType === 'list') {
                                // Send list message
                                messageSendResult = await this.sendWhatsAppMessage(contactId, '', 'list', null);
                            } else if (currentMessageType === 'text' || currentMessageType === 'random-text') {
                                // Send random text message if in random mode
                                if (isCurrentRandomTextMode && currentRandomTexts.length > 0) {
                                    const validTexts = currentRandomTexts.filter((text: string) => text.trim());
                                    const randomIndex = Math.floor(Math.random() * validTexts.length);
                                    const selectedText = validTexts[randomIndex];
                                    messageSendResult = await this.sendWhatsAppMessage(contactId, selectedText, 'text');
                                } else if (typeof currentMessageContent === 'string' && currentMessageContent.trim()) {
                                    // Send regular text message
                                    messageSendResult = await this.sendWhatsAppMessage(contactId, currentMessageContent, 'text');
                                }
                            }

                            if (messageSendResult && messageSendResult?.messageSendResult === 'OK') {
                                contactResults[contactKey][0].status = 'success';
                                contactResults[contactKey][0].sentAt = new Date();
                                contactResults[contactKey][0].messageId = messageSendResult?.id;
                                contactResults[contactKey][0].ackStatus = 'sent';
                                this.successCount++;

                                // Add to message index for read receipt tracking (async, don't await)
                                if (messageSendResult?.id) {
                                    messageIndexService.addEntry({
                                        messageId: messageSendResult.id,
                                        campaignId: this.campaign.id!,
                                        contactId: contactId,
                                        messageIndex: 0,
                                        mediaIndex: undefined,
                                        timestamp: Date.now()
                                    }).catch(err => debugLogger.error('[SendCampaign] Failed to add message to index:', err));
                                }

                                if (orignStatus === 'failed') {
                                    this.errorCount--;
                                }
                            } else {
                                //throw new Error(messageSendResult?.messageSendResult || 'Message send result was not OK');
                                contactResults[contactKey][0].status = 'failed';
                                contactResults[contactKey][0].error = messageSendResult?.messageSendResult || 'Message send result was not OK';
                                contactResults[contactKey][0].sentAt = new Date();
                                contactResults[contactKey][0].messageId = messageSendResult?.id || null;
                                if (orignStatus !== 'failed') {
                                    this.errorCount++;
                                }
                            }
                            this.markDirty(contactResults);
                            this.sentCount++;
                            if (this.sentCount > this.sendTotalCount) {
                                this.sentCount = this.sendTotalCount;
                                debugLogger.warn('sentCount > sendTotalCount 2');
                            }
                            this.startSubIndex++;
                            await this.flushDBWrite();
                            this.throttledProgressCallback();
                            if (await this.pauseForSafetyIfNeeded(contactResults)) {
                                return this.campaign;
                            }
                            //this.setSendingProgress({ sent: this.sentCount, total: this.sendTotalCount });
                            // await new Promise(resolve => setTimeout(resolve, this.messageDelay * 1000));
                            await this.makeDelay();
                        }
                        
                    }


                    // Send each media file separately
                    for (let j = 0; j < this.mediaMessageCount; j++) {
                        if (await this.checkPause()) {
                            return this.campaign;
                        }
                        const mediaIndex = startIdx + j;
                        // if (mediaIndex < this.startSubIndex) continue;
                        const media = this.campaign.messageMedia![j];
                        const orignStatus = contactResults[contactKey][mediaIndex]?.status;
                        if (orignStatus === 'success') { // Skip already sent contacts
                            // this.sentCount++;
                            // if (this.sentCount > this.sendTotalCount) {
                            //     this.sentCount = this.sendTotalCount;
                            //     debugLogger.warn('sentCount > sendTotalCount');
                            // }
                            continue;
                            //this.progressCallback(this.getSendStatus());
                            // this.setSendingProgress({ sent: this.sentCount, total: this.sendTotalCount });
                        }
                        try {
                            // Prepare media for WhatsApp based on mode
                            let preparedMedia;
                            preparedMedia = await this.prepareMediaForWhatsApp(media);

                            // Determine caption based on media caption configuration and random text mode
                            let mediaCaption = '';

                            // First, check if media caption has variations
                            if (preparedMedia.caption) {
                                if (typeof preparedMedia.caption === 'string') {
                                  // Legacy format - caption is just a string
                                  mediaCaption = preparedMedia.caption;
                                } else if (preparedMedia.caption.type === 'random' && Array.isArray(preparedMedia.caption.value)) {
                                  // Caption variations mode - select random variation
                                  const captionVariations = preparedMedia.caption.value.filter((text: string) => text.trim());
                                  if (captionVariations.length > 0) {
                                    const randomIndex = Math.floor(Math.random() * captionVariations.length);
                                    mediaCaption = captionVariations[randomIndex];
                                  }
                                } else {
                                  // Single caption mode
                                  mediaCaption = preparedMedia.caption.value || '';
                                }
                              }

                            // Then, if random text mode is enabled and no caption variations, use random texts
                            if (isCurrentRandomTextMode && currentRandomTexts && currentRandomTexts.length > 0 && !mediaCaption) {
                                const validTexts = currentRandomTexts.filter((text: string) => text.trim());
                                if (validTexts.length > 0) {
                                    const randomIndex = Math.floor(Math.random() * validTexts.length);
                                    mediaCaption = validTexts[randomIndex];
                                }
                            }

                            messageSendResult = await this.sendWhatsAppMessage(
                                contactId,
                                mediaCaption,
                                'media',
                                preparedMedia
                            );
                            if (messageSendResult && messageSendResult?.messageSendResult === 'OK') {
                                const ack = messageSendResult.ack || 1;
                                let ackStatus = 'sent';
                                if(ack == 3) {
                                    ackStatus = 'read';
                                } else if (ack == 2) {
                                    ackStatus = 'delivered';
                                }
                                contactResults[contactKey][mediaIndex].status = 'success';
                                contactResults[contactKey][mediaIndex].sentAt = new Date();
                                contactResults[contactKey][mediaIndex].messageId = messageSendResult?.id;
                                contactResults[contactKey][mediaIndex].ackStatus = ackStatus;
                                contactResults[contactKey][mediaIndex].mediaIndex = j;
                                this.successCount++;

                                // Add to message index for read receipt tracking (async, don't await)
                                if (messageSendResult?.id) {
                                    messageIndexService.addEntry({
                                        messageId: messageSendResult.id,
                                        campaignId: this.campaign.id!,
                                        contactId: contactId,
                                        messageIndex: mediaIndex,
                                        mediaIndex: j,
                                        timestamp: Date.now()
                                    }).catch(err => debugLogger.error('[SendCampaign] Failed to add message to index:', err));
                                }

                                if (orignStatus === 'failed') {
                                    this.errorCount--;
                                }
                            } else {
                                //throw new Error(messageSendResult?.messageSendResult || 'Message send result was not OK');
                                contactResults[contactKey][mediaIndex].status = 'failed';
                                contactResults[contactKey][mediaIndex].error = messageSendResult?.messageSendResult || 'Message send result was not OK';
                                contactResults[contactKey][mediaIndex].sentAt = new Date();
                                contactResults[contactKey][mediaIndex].messageId = messageSendResult?.id || null;
                                if (orignStatus !== 'failed') {
                                    this.errorCount++;
                                }
                            }
                            this.markDirty(contactResults);
                            await this.flushDBWrite();
                            // this.progressCallback(this.getSendStatus());
                            // if (this.resumeMode) {
                            //     this.setPausedCampaign(updatedCampaign);
                            // }

                        } catch (mediaError: any) {
                            this.dispatchSession?.assertCurrent();
                            debugLogger.error(`Failed to send media file ${media.name || media.id}:`, mediaError);
                            // Continue with other media files but mark this one as failed
                            contactResults[contactKey][mediaIndex].status = 'failed';
                            contactResults[contactKey][mediaIndex].error = mediaError?.message || 'Unknown error';
                            contactResults[contactKey][mediaIndex].sentAt = new Date();
                            contactResults[contactKey][mediaIndex].messageId = null;
                            if (orignStatus !== 'failed') {
                                this.errorCount++;
                            }
                        }
                        this.sentCount++;
                        if (this.sentCount > this.sendTotalCount) {
                            this.sentCount = this.sendTotalCount;
                            debugLogger.warn('sentCount > sendTotalCount 3');
                        }
                        this.throttledProgressCallback();
                        if (await this.pauseForSafetyIfNeeded(contactResults)) {
                            return this.campaign;
                        }
                        // this.setSendingProgress({ sent: this.sentCount, total: this.sendTotalCount });
                        // Small delay between multiple media files
                        await this.makeDelay();

                        this.startSubIndex++;
                    }
                    this.startIndex++;
                    this.startSubIndex = 0;

                    // Update contact result for new map format


                    // Update campaign progress
                    // await campaignService.updateContactResult(campaignId, contact.id, {
                    //   status: 'success',
                    //   sentAt: new Date()
                    // });

                } catch (error: any) {
                    debugLogger.error(`Failed to send to ${contactId}:`, error);
                    for (let ii = 0; ii < contactResults[contactKey].length; ii++) {
                        this.sentCount++;
                        if (this.sentCount > this.sendTotalCount) {
                            this.sentCount = this.sendTotalCount;
                            debugLogger.warn('sentCount > sendTotalCount 5');
                        }
                        // setSendingProgress({ sent: this.sentCount, total: this.sendTotalCount })
                        if (contactResults[contactKey][ii].status === 'success' || contactResults[contactKey][ii].status === 'failed') {
                            continue;
                        }
                        const orignStatus = contactResults[contactKey][ii].status;
                        contactResults[contactKey][ii].status = 'failed';
                        contactResults[contactKey][ii].error = error?.message || error;
                        contactResults[contactKey][ii].sentAt = new Date();
                        contactResults[contactKey][ii].messageId = null;
                        if (orignStatus !== 'failed') {
                            this.errorCount++;
                        }
                    }
                    this.markDirty(contactResults);
                }
                // Flush any remaining dirty data after each contact
                await this.flushDBWrite(true);
                this.throttledProgressCallback();
                if (await this.pauseForSafetyIfNeeded(contactResults)) {
                    return this.campaign;
                }



                // Add delay between messages if specified
                // if (this.messageDelay > 0 && i < this.contactCount - 1) {
                //     await new Promise(resolve => setTimeout(resolve, this.messageDelay * 1000));
                // }
            }

            // Mark campaign as completed - force flush and final progress update
            this.lastProgressTime = 0; // Reset throttle to ensure final callback fires
            return await this.updateCampaign({
                status: 'completed',
                completedAt: new Date(),
                contactResults: contactResults,
                successCount: this.successCount,
                failedCount: this.errorCount
            });
        } catch (error: any) {
            if (this.dispatchSession && !this.dispatchSession.current()) throw error;
            this.lastProgressTime = 0; // Reset throttle for error callback
            return this.updateCampaign({
                status: 'failed',
                failedAt: new Date(),
                failureReason: error?.message || JSON.stringify(error)
            });
        }
    }

}

export default SendCampaignMessage;

// Static methods for easier usage
export const createSendCampaignMessage = (
    campaign: DbCampaign,
    messageDelay: number = 3,
    progressCallback?: any,
    dispatchSession?: DispatchSession
) => {
    return new SendCampaignMessage(campaign, messageDelay, progressCallback, dispatchSession);
};
