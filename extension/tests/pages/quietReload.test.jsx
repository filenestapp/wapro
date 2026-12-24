import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useWorkflows } from '../../src/pages/Workflows/hooks/useWorkflows';
import { usePlugins } from '../../src/pages/Plugins/hooks/usePlugins';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { pluginService } from '../../src/services/pluginService';

const t = (key) => key;
const toasts = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };

// While loading is true, the pages show only a spinner: an open designer or form would be lost.
describe('a quiet reload keeps the page', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it.each([
    ['Flows', () => vi.spyOn(hybridDataProvider.actions, 'list'), useWorkflows, 'loadWorkflows', 'workflows'],
    ['plugins', () => vi.spyOn(pluginService, 'getPlugins'), usePlugins, 'fetchPlugins', 'plugins'],
  ])('of %s', async (_what, spyOnList, useList, load, items) => {
    const list = spyOnList().mockResolvedValue([]);
    const seen = [];
    const { result } = renderHook(() => {
      const value = useList(t, toasts);
      seen.push(value.loading);
      return value;
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    seen.length = 0;
    const reload = async (options) => {
      let answer;
      list.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      let done;
      await act(async () => { done = result.current[load](options); });
      await act(async () => { answer([{ id: 1 }]); await done; });
    };
    await reload({ quiet: true });
    expect(result.current[items]).toEqual([{ id: 1 }]);
    expect(seen).not.toContain(true);
    await reload();
    expect(seen).toContain(true);
  });
});
