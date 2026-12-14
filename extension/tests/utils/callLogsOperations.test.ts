import { describe, expect, it, vi } from 'vitest';
import { createCallLogOps } from '../../src/utils/database/operations/callLogs';

const participant = {
  server: 'c.us',
  user: '10001',
  _serialized: '10001@c.us',
};

function createCallLog(overrides: Record<string, unknown> = {}) {
  return {
    id: 'call-1',
    remote: participant,
    from: participant,
    to: participant,
    fromMe: false,
    type: 'voice',
    timestamp: new Date(1700000000000),
    callOutcome: 'Missed',
    callDuration: 0,
    version: 1,
    ...overrides,
  } as any;
}

describe('call log database operations', () => {
  it('increments the version when a final outcome changes', async () => {
    const existing = createCallLog();
    const db = {
      callLogs: {
        get: vi.fn().mockResolvedValue(existing),
        update: vi.fn().mockResolvedValue(1),
      },
      transaction: vi.fn(async (_mode: string, _table: unknown, callback: () => Promise<void>) => callback()),
    } as any;

    const ops = createCallLogOps({ db, log: vi.fn() });
    const result = await ops.bulkUpsertCallLogs([
      createCallLog({ callOutcome: 'Completed', callDuration: 42, version: 1 }),
    ]);

    expect(result.updatedIds).toEqual(['call-1']);
    expect(db.callLogs.update).toHaveBeenCalledWith(
      'call-1',
      expect.objectContaining({
        callOutcome: 'Completed',
        callDuration: 42,
        version: 2,
      })
    );
  });

  it('skips an unchanged call log', async () => {
    const existing = createCallLog();
    const db = {
      callLogs: {
        get: vi.fn().mockResolvedValue(existing),
        update: vi.fn(),
      },
      transaction: vi.fn(async (_mode: string, _table: unknown, callback: () => Promise<void>) => callback()),
    } as any;

    const ops = createCallLogOps({ db, log: vi.fn() });
    const result = await ops.bulkUpsertCallLogs([createCallLog()]);

    expect(result.updatedIds).toEqual([]);
    expect(result.needSyncLogs).toEqual([]);
    expect(db.callLogs.update).not.toHaveBeenCalled();
  });
});
