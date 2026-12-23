import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useWorkflows } from '../../src/pages/Workflows/hooks/useWorkflows';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import * as transfer from '../../src/utils/configTransfer';

afterEach(() => vi.restoreAllMocks());

const flow = (id, token) => ({
  id,
  name: id,
  isDefault: false,
  action: JSON.stringify({ webhookUrl: 'https://a.example/hook', ...(token && { token }) }),
});
const t = (key) => key;

async function openFlows(list) {
  vi.spyOn(hybridDataProvider.actions, 'list').mockResolvedValue(list);
  const notify = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };
  const { result } = renderHook(() => useWorkflows(t, notify));
  await waitFor(() => expect(result.current.workflows).toHaveLength(list.length));
  return { result, notify };
}

it('leaves tokens out of an exported file and says so', async () => {
  const file = vi.spyOn(transfer, 'exportRecords').mockImplementation(() => {});
  const { result, notify } = await openFlows([flow('a', 'top-secret'), flow('b')]);
  act(() => result.current.exportWorkflows('json'));
  expect(JSON.stringify(file.mock.calls)).toContain('a.example');
  expect(JSON.stringify(file.mock.calls)).not.toContain('top-secret');
  expect(notify.warning).toHaveBeenCalledWith('warning', 'fpExportWithoutTokens');

  notify.warning.mockClear();
  act(() => result.current.exportWorkflows('csv', ({ id }) => id === 'b'));
  expect(notify.warning).not.toHaveBeenCalled();
});

it('keeps the token of a flow that is imported over itself', async () => {
  const save = vi.spyOn(hybridDataProvider.actions, 'bulkUpsert').mockResolvedValue({ addedIds: [], updatedIds: ['a'] });
  const { result } = await openFlows([flow('a', 'top-secret')]);
  await act(() => result.current.importWorkflows([flow('a'), flow('new')]));
  const [first, second] = save.mock.calls[0][0];
  expect(JSON.parse(first.action).token).toBe('top-secret');
  expect(second.action).toBe(flow('new').action);
});
