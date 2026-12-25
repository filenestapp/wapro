// The codes that the extension stores for the reasons it knows.
const codes: Record<string, string> = {
  GUEST_BULK_LIMIT: 'campaigns.reason.guestLimit',
  WHATSAPP_NOT_ANSWERING: 'campaigns.reason.noAnswer',
  DEVICE_OFFLINE: 'campaigns.reason.offline',
  SCHEDULE_MISSED: 'campaigns.reason.scheduleMissed',
  CSV_RECOVERY_BLOCKED: 'campaigns.reason.csv',
};

export interface CampaignReason { id: string; values?: Record<string, number> }

/** The text for why a campaign stopped, or null when the extension stored another error. */
export const campaignReason = (reason: string): CampaignReason | null => {
  if (Object.hasOwn(codes, reason)) return { id: codes[reason] };
  // The extension stores this one as a sentence with its two numbers.
  const [, percent, count] = /^Paused automatically because failure rate reached (\d+)% after (\d+) attempts$/.exec(reason) || [];
  return percent ? { id: 'campaigns.reason.failureRate', values: { percent: Number(percent), count: Number(count) } } : null;
};
