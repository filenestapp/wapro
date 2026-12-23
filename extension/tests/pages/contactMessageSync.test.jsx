import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const upload = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/sync/chatListSyncManager', () => ({
  chatListSyncManager: { syncContactMessagesPaginated: upload },
}));

import { useContactMessageSync } from '../../src/pages/Contacts/hooks/useContactMessageSync';

const contact = { id: 'a@c.us' };
const t = (key) => key;
const result = (changes) => ({ success: true, messageCount: 0, refusedCount: 0, ...changes });
const render = () => {
  const showAlert = vi.fn();
  return { showAlert, hook: renderHook(() => useContactMessageSync(showAlert, t)).result };
};

beforeEach(() => { upload.mockReset(); });

describe('message sync of one contact', () => {
  it.each([
    ['a stop', { success: false, stopped: true, refusedCount: 1 }, ['messageSyncOff']],
    ['a failure', { success: false, refusedCount: 1 }, ['syncFailed']],
    ['messages that cannot be stored', { refusedCount: 1 }, ['messagesNotStored']],
    ['success', {}, []],
  ])('reports %s', async (_name, changes, messages) => {
    upload.mockResolvedValue(result(changes));
    const { showAlert, hook } = render();
    await act(() => hook.current.startSync(contact, 'full', true));
    expect(showAlert.mock.calls.map(([alert]) => alert.message)).toEqual(messages);
    expect(hook.current.isSyncing(contact.id)).toBe(false);
  });

  it('stays cancelled, whatever the cancelled run still returns, and does not disturb the next one', async () => {
    const runs = [];
    upload.mockImplementation((_contact, options) => new Promise((resolve) => runs.push({ resolve, options })));
    const { showAlert, hook } = render();
    let first;
    act(() => { first = hook.current.startSync(contact); });
    act(() => hook.current.cancelSync(contact.id));
    expect(runs[0].options.signal.aborted).toBe(true);
    expect(hook.current.getSyncState(contact.id).phase).toBe('cancelled');
    let second;
    act(() => { second = hook.current.startSync(contact); });
    await act(async () => {
      runs[0].options.onProgress({ phase: 'completed', batchCount: 1, syncedMessages: 9 });
      runs[0].resolve(result({ refusedCount: 2 }));
      await first;
    });
    expect(showAlert).not.toHaveBeenCalled();
    expect(hook.current.getSyncState(contact.id)).toMatchObject({ syncing: true, phase: 'initializing' });
    act(() => hook.current.cancelSync(contact.id));
    expect(runs[1].options.signal.aborted).toBe(true);
    runs[1].resolve(result({ success: false }));
    await act(() => second);
    expect(hook.current.getSyncState(contact.id).phase).toBe('cancelled');
  });
});
