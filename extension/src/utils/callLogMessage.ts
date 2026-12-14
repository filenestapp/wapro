export interface SerializedWid {
  server?: string;
  user?: string;
  _serialized?: string;
  device?: string | number;
}

export interface CallLogParticipant {
  participant?: SerializedWid | string | null;
  outcome?: number | string | null;
}

export interface CallLogMessageFields {
  callOutcome?: string | null;
  isVideoCall?: boolean | null;
  callDuration?: number | null;
  callCreator?: SerializedWid | string | null;
  callParticipants?: CallLogParticipant[] | null;
  callSilenceReason?: string | null;
  calledCiphertextDecrypted?: boolean | null;
  isCallLink?: boolean | null;
  callLinkToken?: string | null;
  viewMode?: string | null;
  messageRangeIndex?: string | null;
  rowId?: number | string | null;
  isMdHistoryMsg?: boolean | null;
  ephemeralDuration?: number | null;
}

export interface CallLogMessageBody extends CallLogMessageFields {
  id?: string;
  remote?: SerializedWid | string | null;
  from?: SerializedWid | string | null;
  to?: SerializedWid | string | null;
  fromMe?: boolean;
  timestamp?: number;
  t?: number;
  star?: boolean | null;
}

function hasOwn(value: any, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value || {}, key);
}

function pickPresent<T extends Record<string, any>>(input: T): Partial<T> {
  return Object.entries(input).reduce((acc, [key, value]) => {
    if (value !== undefined) {
      (acc as any)[key] = value;
    }
    return acc;
  }, {} as Partial<T>);
}

export function serializeWid(value: any): SerializedWid | string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') return value;

  const serialized = value._serialized || value.serialized || value.id?._serialized;
  const server = value.server || value.id?.server;
  const user = value.user || value.id?.user;
  const device = value.device || value.id?.device;

  if (serialized || server || user || device) {
    return pickPresent({
      server,
      user,
      _serialized: serialized || (user && server ? `${user}@${server}` : undefined),
      device,
    }) as SerializedWid;
  }

  return value;
}

function normalizeParticipant(value: any): CallLogParticipant {
  return pickPresent({
    participant: serializeWid(value?.participant),
    outcome: value?.outcome,
  }) as CallLogParticipant;
}

export function getCallLogMessageFields(message: any): CallLogMessageFields {
  if (!message || message.type !== 'call_log') return {};

  return pickPresent({
    callOutcome: hasOwn(message, 'callOutcome') ? message.callOutcome : undefined,
    isVideoCall: hasOwn(message, 'isVideoCall') ? message.isVideoCall : undefined,
    callDuration: hasOwn(message, 'callDuration') ? message.callDuration : undefined,
    callCreator: hasOwn(message, 'callCreator') ? serializeWid(message.callCreator) : undefined,
    callParticipants: hasOwn(message, 'callParticipants') && Array.isArray(message.callParticipants)
      ? message.callParticipants.map(normalizeParticipant)
      : (hasOwn(message, 'callParticipants') ? message.callParticipants : undefined),
    callSilenceReason: hasOwn(message, 'callSilenceReason') ? message.callSilenceReason : undefined,
    calledCiphertextDecrypted: hasOwn(message, 'calledCiphertextDecrypted') ? message.calledCiphertextDecrypted : undefined,
    isCallLink: hasOwn(message, 'isCallLink') ? message.isCallLink : undefined,
    callLinkToken: hasOwn(message, 'callLinkToken') ? message.callLinkToken : undefined,
    viewMode: hasOwn(message, 'viewMode') ? message.viewMode : undefined,
    messageRangeIndex: hasOwn(message, 'messageRangeIndex') ? message.messageRangeIndex : undefined,
    rowId: hasOwn(message, 'rowId') ? message.rowId : undefined,
    isMdHistoryMsg: hasOwn(message, 'isMdHistoryMsg') ? message.isMdHistoryMsg : undefined,
    ephemeralDuration: hasOwn(message, 'ephemeralDuration') ? message.ephemeralDuration : undefined,
  }) as CallLogMessageFields;
}

export function getCallLogMessageBody(message: any): CallLogMessageBody {
  const id = message?.id?._serialized || message?.serialized || message?.id;
  const remote = message?.id?.remote || message?.remote;
  const timestamp = message?.t || message?.timestamp;

  return pickPresent({
    id,
    remote: serializeWid(remote),
    from: serializeWid(message?.from),
    to: serializeWid(message?.to),
    fromMe: message?.id?.fromMe ?? message?.fromMe,
    timestamp,
    t: message?.t,
    star: hasOwn(message, 'star') ? message.star : undefined,
    ...getCallLogMessageFields(message),
  }) as CallLogMessageBody;
}

export function stringifyCallLogMessageBody(message: any): string {
  return JSON.stringify(getCallLogMessageBody(message));
}
