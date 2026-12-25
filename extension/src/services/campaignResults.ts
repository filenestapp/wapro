import type { CampaignContactRecord, DbCampaign } from '../types/whatsapp';
import { convertContactIdToKey } from '../utils/common';

/**
 * The error of a message that was handed to WhatsApp without an answer. It may have arrived, so it is never sent again
 * by itself. A fixed code, because a text cannot be recognised in another language.
 */
export const SEND_UNCONFIRMED = 'SEND_UNCONFIRMED';

/** The reason of a pause after `UNANSWERED_LIMIT` messages in a row without an answer. */
export const WHATSAPP_NOT_ANSWERING = 'WHATSAPP_NOT_ANSWERING';
export const UNANSWERED_LIMIT = 3;

/** The reason of a pause without an internet connection. No message was used up for it. */
export const DEVICE_OFFLINE = 'DEVICE_OFFLINE';
/** Its time passed long ago while nothing could be sent, so the person decides. */
export const SCHEDULE_MISSED = 'SCHEDULE_MISSED';
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export const isUnconfirmed = (entry?: Pick<CampaignContactRecord, 'status' | 'error'> | null) =>
  entry?.status === 'failed' && entry.error === SEND_UNCONFIRMED;

export type ResultMap = Record<string, CampaignContactRecord[]>;

/** Where the result of one message is: in the rows of a CSV campaign, or in the list of a recipient. */
export interface ResultSlot { key?: string; index: number }

export const resultAt = (campaign: DbCampaign, { key, index }: ResultSlot): CampaignContactRecord | undefined => {
  const results = campaign.contactResults as any;
  return key === undefined ? results?.[index] : results?.[key]?.[index];
};

/** The rows of a CSV campaign. Two rows can have the same recipient, so they must not become a map. */
export function csvRowsOf(campaign: DbCampaign): CampaignContactRecord[] | null {
  const rows = campaign.contactResults;
  return Array.isArray(rows) && rows.some(row => row?.placeholders != null || row?.csvMessageType) ? rows : null;
}

export function countResults(campaign: DbCampaign) {
  const entries = (Object.values(campaign.contactResults ?? {}) as Array<CampaignContactRecord | CampaignContactRecord[]>).flat();
  return {
    successCount: entries.filter(entry => entry?.status === 'success' || entry?.status === 'sent').length,
    failedCount: entries.filter(entry => entry?.status === 'failed').length,
  };
}

/** Whether a message still waits to be sent. Without one there is nothing to pause. */
export const hasWaiting = (campaign: DbCampaign): boolean =>
  (Object.values(campaign.contactResults ?? {}) as any[]).flat().some(entry => entry?.status === 'pending');

export const countUnconfirmed = (campaign: DbCampaign): number =>
  (Object.values(campaign.contactResults ?? {}) as any[]).flat().filter(isUnconfirmed).length;

/**
 * Whether the newest run that the cloud knows is the newest one here. Every run after the first one sets `resumedAt`,
 * so another time means that another device has sent the campaign meanwhile.
 */
export const isSameRun = (here?: Date | string | null, inCloud?: Date | string | null): boolean =>
  !inCloud || (!!here && Math.abs(new Date(here).getTime() - new Date(inCloud).getTime()) < 1000);

/** Another device knows that a message has arrived, of which this one does not know it. */
export const isConfirmedBy = (entry: CampaignContactRecord, answer?: CampaignContactRecord | null) =>
  isUnconfirmed(entry) && (answer?.status === 'success' || answer?.status === 'sent');

/**
 * A campaign from the cloud can be older than what this device has sent. A message that was sent, or that may have
 * arrived, never waits again. Called inside the update transaction.
 */
export function keepSentResults(existing: DbCampaign, patch: Partial<DbCampaign>): Partial<DbCampaign> | undefined {
  const own = existing.contactResults as ResultMap | undefined | null;
  if (patch.version === undefined || !Array.isArray(patch.contactResults) || !own || Array.isArray(own)) return;
  const incoming: ResultMap = {};
  for (const entry of patch.contactResults) {
    if (entry?.contactId) (incoming[convertContactIdToKey(entry.contactId)] ??= []).push(entry);
  }
  const contactResults: ResultMap = { ...incoming };
  for (const [key, entries] of Object.entries(own)) {
    if (!Array.isArray(entries)) continue;
    const answers = incoming[key] ?? [];
    contactResults[key] = entries.map((entry, i) => {
      // One answer for all messages of a recipient is the old format.
      const answer = answers.length === 1 ? answers[0] : answers[i];
      if (!answer || (entry?.status !== 'pending' && !isConfirmedBy(entry, answer))) return entry;
      return { ...entry, error: undefined, ...answer, mediaIndex: entry.mediaIndex };
    });
  }
  return { contactResults: contactResults as any, ...countResults({ ...existing, contactResults: contactResults as any }) };
}
