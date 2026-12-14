import type { DbCallLog } from '../types/whatsapp';

export function normalizeCallLogTimestamp(value?: number | string | null): Date {
  if (value === null || value === undefined) return new Date();
  const num = Number(value);
  if (Number.isNaN(num)) return new Date();
  const ms = num < 1e12 ? num * 1000 : num;
  return new Date(ms);
}

export function mapRawCallLog(raw: any): DbCallLog | null {
  if (!raw) return null;
  const id = raw?.id?._serialized || raw.id;
  if (!id) return null;

  return {
    id,
    remote: raw?.id?.remote || raw.remote || '',
    from: raw.from,
    to: raw.to,
    fromMe: !!(raw?.id?.fromMe ?? raw.fromMe),
    type: raw.type,
    timestamp: normalizeCallLogTimestamp(raw.t || raw.timestamp),
    callOutcome: raw.callOutcome,
    isVideoCall: raw.isVideoCall,
    callDuration: raw.callDuration,
    callCreator: raw.callCreator,
    callParticipants: raw.callParticipants,
    viewMode: raw.viewMode,
    messageRangeIndex: raw.messageRangeIndex,
    rowId: raw.rowId,
    isMdHistoryMsg: raw.isMdHistoryMsg,
    isCallLink: raw.isCallLink,
    star: raw.star,
    ephemeralDuration: raw.ephemeralDuration,
    version: raw.version || 1,
  };
}
