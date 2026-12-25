import type { CampaignContactRecord, DbCampaign } from '../types/whatsapp';
import { isConfirmedBy } from './campaignResults';

export const CSV_RECOVERY_BLOCKED = 'CSV_RECOVERY_BLOCKED';

const hasCsvData = (row: CampaignContactRecord) => row?.placeholders != null || !!row?.csvMessageType;
// Legacy CSV imports have a generated name but no dedicated campaign-type
// column. Ordinary local campaigns have a recipient-keyed results object.
const isCsv = (campaign: DbCampaign) => {
  const rows = campaign.contactResults;
  if (Array.isArray(rows) && rows.some(hasCsvData)) return true;
  return campaign.name?.startsWith('CSV Campaign ') && (rows == null || Array.isArray(rows));
};

function samePlaceholders(a: Record<string, string>, b?: Record<string, string>) {
  return !!b && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.prototype.hasOwnProperty.call(b, key) && a[key] === b[key]);
}

function matchesRecipients(ids: string[], rows: CampaignContactRecord[]) {
  return Array.isArray(ids) && ids.length > 0 && ids.length === rows.length &&
    rows.every((row, i) => !!row?.contactId && row.contactId === ids[i]);
}

export function cannotResumeCsv(campaign: DbCampaign) {
  if (campaign.failureReason === CSV_RECOVERY_BLOCKED) return true;
  if (!isCsv(campaign)) return false;
  const rows = campaign.contactResults;
  return !Array.isArray(rows) || !matchesRecipients(campaign.contactIds, rows) ||
    rows.some(row => !row.placeholders || typeof row.placeholders !== 'object' ||
      Array.isArray(row.placeholders) || row.csvMessageType !== rows[0].csvMessageType ||
      !['pending', 'sent', 'success', 'failed'].includes(row.status) ||
      (row.csvMessageType === 'random-text' && !row.messageContent));
}

// Called inside the Dexie update transaction, before a versioned download
// replaces the original rows. A repeated phone number is not a unique key.
export function reconcileCsvDownload(existing: DbCampaign, patch: Partial<DbCampaign>): Partial<DbCampaign> | undefined {
  if (patch.version === undefined || (!isCsv(existing) && existing.failureReason !== CSV_RECOVERY_BLOCKED)) return;
  const local = existing.contactResults;
  const incoming = patch.contactResults;
  const ids = patch.contactIds ?? existing.contactIds;
  const status = existing.status === 'cancelled' || existing.status === 'completed'
    ? existing.status : patch.status ?? existing.status;
  const terminal = status === 'completed' || status === 'cancelled';
  const blocked: Partial<DbCampaign> = {
    contactIds: existing.contactIds,
    successCount: existing.successCount,
    failedCount: existing.failedCount,
    contactResults: local,
    messageContent: existing.messageContent,
    messageMedia: existing.messageMedia,
    failureReason: CSV_RECOVERY_BLOCKED,
    status: terminal ? status : 'paused',
  };
  if (cannotResumeCsv(existing) || !Array.isArray(local) ||
      !matchesRecipients(ids, local) ||
      (patch.messageContent !== undefined && patch.messageContent !== existing.messageContent)) return blocked;
  if (incoming === undefined) return { status, messageMedia: existing.messageMedia };
  if (!Array.isArray(incoming) || incoming.length !== local.length) return blocked;

  // The server preserves order within a recipient's group but can move the
  // group. Consume one receipt per occurrence in the original CSV order.
  const groups = new Map<string, CampaignContactRecord[]>();
  for (let i = incoming.length - 1; i >= 0; i--) {
    const receipt = incoming[i];
    if (!receipt?.contactId) return blocked;
    const group = groups.get(receipt.contactId);
    if (group) group.push(receipt);
    else groups.set(receipt.contactId, [receipt]);
  }

  const merged: CampaignContactRecord[] = [];
  for (const previous of local) {
    const next = groups.get(previous.contactId)?.pop();
    if (!next || !['pending', 'sent', 'success', 'failed'].includes(next.status)) return blocked;
    // The remote result may only carry the contact ID and receipt. Never
    // substitute different personalization or reset a completed attempt.
    if ((next.csvMessageType && next.csvMessageType !== previous.csvMessageType) ||
        (next.messageContent !== undefined && next.messageContent !== previous.messageContent) ||
        (next.placeholders && !samePlaceholders(next.placeholders, previous.placeholders))) return blocked;
    if (previous.status !== 'pending' && !isConfirmedBy(previous, next)) {
      merged.push(previous);
    } else {
      merged.push({ ...previous, status: next.status, error: next.error, sentAt: next.sentAt });
    }
  }
  return {
    status,
    contactResults: merged,
    messageMedia: existing.messageMedia,
    successCount: merged.filter(row => row.status === 'success' || row.status === 'sent').length,
    failedCount: merged.filter(row => row.status === 'failed').length,
  };
}
