export type CallLogDirection = 'incoming' | 'outgoing';

export interface ResolvedCallLogParticipants {
  direction: CallLogDirection;
  remoteId: string;
  fromId: string;
  toId: string;
  fromIsSelf: boolean;
  toIsSelf: boolean;
}

export const normalizeCallLogParticipantId = (value: unknown): string => {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value !== 'object') return '';

  const candidate = value as Record<string, unknown>;
  if (typeof candidate._serialized === 'string') return candidate._serialized.trim();
  if (typeof candidate.id === 'string') return candidate.id.trim();
  if (typeof candidate.remote === 'string') return candidate.remote.trim();
  if (typeof candidate.user === 'string' && typeof candidate.server === 'string') {
    return `${candidate.user.trim()}@${candidate.server.trim()}`;
  }

  return '';
};

export const resolveCallLogParticipants = (log: any): ResolvedCallLogParticipants => {
  const fromMe = Boolean(log?.id?.fromMe ?? log?.fromMe);
  const remoteId = normalizeCallLogParticipantId(log?.id?.remote) || normalizeCallLogParticipantId(log?.remote);

  return {
    direction: fromMe ? 'outgoing' : 'incoming',
    remoteId,
    fromId: fromMe ? '' : remoteId,
    toId: fromMe ? remoteId : '',
    fromIsSelf: fromMe,
    toIsSelf: !fromMe,
  };
};
