import type { ChatMessage } from '../types/whatsapp';
import {
  getCallLogMessageFields,
  stringifyCallLogMessageBody,
} from './callLogMessage';

function getSerializedId(value: any): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return String(value);

  return getSerializedId(
    value._serialized || value.serialized || value.id || value.key || value.messageId
  );
}

/**
 * Returns the stable WhatsApp message ID used by both chat messages and call logs.
 * WPP has returned the ID as a string, an object, and a nested object across versions.
 */
export function getCallLogRecordId(value: any): string | null {
  if (!value) return null;
  return getSerializedId(value.id) || getSerializedId(value.serialized) || getSerializedId(value.messageId);
}

/**
 * Replaces stale call fields on a chat message with the values from the device call log.
 * The call log is authoritative because WhatsApp can initially materialize a call chat
 * message as Missed before the final call outcome is available.
 */
export function reconcileCallLogMessage<T extends ChatMessage>(message: T, callLog: any): T {
  if (!message || message.type !== 'call_log' || !callLog) return message;

  const reconciled = {
    ...message,
    ...getCallLogMessageFields({ ...callLog, type: 'call_log' }),
  } as T;

  reconciled.body = stringifyCallLogMessageBody(reconciled);
  return reconciled;
}

/**
 * Reconciles only exact ID matches. A fuzzy participant/time match could attach the
 * outcome of a different call when several calls happen close together, so unmatched
 * messages are intentionally left unchanged.
 */
export function reconcileCallLogMessages<T extends ChatMessage>(
  messages: T[],
  callLogs: any[]
): T[] {
  if (!Array.isArray(messages) || !Array.isArray(callLogs) || callLogs.length === 0) {
    return messages;
  }

  const callLogById = new Map<string, any>();
  for (const callLog of callLogs) {
    const id = getCallLogRecordId(callLog);
    if (id) callLogById.set(id, callLog);
  }

  return messages.map(message => {
    const id = getCallLogRecordId(message);
    const callLog = id ? callLogById.get(id) : undefined;
    return callLog ? reconcileCallLogMessage(message, callLog) : message;
  });
}
