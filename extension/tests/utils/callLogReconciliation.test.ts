import { describe, expect, it } from 'vitest';
import {
  getCallLogRecordId,
  reconcileCallLogMessages,
} from '../../src/utils/callLogReconciliation';

describe('call log reconciliation', () => {
  it('uses the call log outcome when the chat message is stale', () => {
    const message = {
      id: 'call-1',
      serialized: 'call-1',
      type: 'call_log',
      body: JSON.stringify({ id: 'call-1', callOutcome: 'Missed' }),
      timestamp: 1700000000,
      callOutcome: 'Missed',
    } as any;

    const [reconciled] = reconcileCallLogMessages([message], [
      {
        id: { _serialized: 'call-1' },
        type: 'voice',
        callOutcome: 'Completed',
        callDuration: 42,
        isVideoCall: false,
      },
    ]);

    expect(reconciled.callOutcome).toBe('Completed');
    expect(reconciled.callDuration).toBe(42);
    expect(JSON.parse(reconciled.body)).toMatchObject({
      id: 'call-1',
      callOutcome: 'Completed',
      callDuration: 42,
    });
  });

  it('supports nested call log IDs', () => {
    expect(getCallLogRecordId({ id: { id: { _serialized: 'call-2' } } })).toBe('call-2');
  });

  it('does not apply a different call log to an unmatched message', () => {
    const message = {
      id: 'call-1',
      serialized: 'call-1',
      type: 'call_log',
      body: '{}',
      timestamp: 1700000000,
      callOutcome: 'Missed',
    } as any;

    const [result] = reconcileCallLogMessages([message], [
      { id: { _serialized: 'call-2' }, callOutcome: 'Completed' },
    ]);

    expect(result).toBe(message);
    expect(result.callOutcome).toBe('Missed');
  });
});
