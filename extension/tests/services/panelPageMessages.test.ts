import { afterEach, expect, it, vi } from 'vitest';
import * as bridge from '../../src/utils/desktopPanelBridge';
import { whatsappService } from '../../src/services/whatsapp';
import { pluginService } from '../../src/services/pluginService';
import { hybridDataProvider } from '../../src/services/dataProvider';

afterEach(() => vi.restoreAllMocks());

async function ask(type: string, payload: any) {
  const post = vi.spyOn(bridge, 'postMessageToHost').mockImplementation(() => {});
  await whatsappService.handleMessage(new MessageEvent('message', { source: window, data: { type, requestId: 'r1', payload } }));
  return post.mock.calls.at(-1)![0] as any;
}

it('answers a plugin sync with its outcome only', async () => {
  vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(null);
  const sync = vi.spyOn(pluginService, 'syncContact').mockResolvedValue(undefined);
  const request = { pluginId: 'crm', chatId: '1@c.us' };
  expect(await ask('SYNC_TO_PLUGIN', request)).toEqual({
    type: 'SYNC_TO_PLUGIN_RESPONSE', requestId: 'r1', payload: { success: true, ...request },
  });
  sync.mockRejectedValue(new Error('Please sign in to WA Pro first.'));
  expect((await ask('SYNC_TO_PLUGIN', request)).payload).toEqual({ success: false, error: 'Please sign in to WA Pro first.' });
});

it('lists flows and plugins for the page without their request settings', async () => {
  vi.spyOn(hybridDataProvider.actions, 'list').mockResolvedValue([
    { id: 'f', name: 'Flow', action: { actionId: 'act-1', contextCount: 3 } },
  ] as any);
  const flows = await ask('LIST_ACTIONS_REQUEST', { all: 'all' });
  expect(flows.payload.data[0]).toMatchObject({ id: 'f', name: 'Flow', action: { contextCount: 3 } });
  expect(JSON.stringify(flows)).not.toContain('act-1');

  vi.spyOn(pluginService, 'getPlugins').mockResolvedValue([
    { id: 'p', name: 'CRM', icon: 'i', position: 'below-name', enabled: true, scope: 'all', actionId: 'act-1', syncActionId: 'act-2' },
  ] as any);
  const content = { name: 'Card', content: 'Text', link: '', sync: true };
  vi.spyOn(pluginService, 'loadCards').mockResolvedValue([content]);
  const plugins = await ask('PLUGINS_REQUEST', { chatId: '1@c.us' });
  expect(plugins.payload.enabledPlugins).toEqual([{ id: 'p', name: 'CRM', icon: 'i', position: 'below-name', content }]);
});
