import { afterEach, describe, expect, it, vi } from 'vitest';
import { pluginCard, pluginService } from '../../src/services/pluginService';
import { integrationService } from '../../src/services/integrationService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { APIError } from '../../src/services/apiClient';
import { translations } from '../../src/i18n/translations';

afterEach(() => vi.restoreAllMocks());
const plugin: any = { id: 'p1', name: 'CRM', actionId: 'act-1', syncActionId: 'act-2', enabled: true };
const getUser = async () => null;
const action = (kind: string) => vi.spyOn(integrationService, 'getAction').mockResolvedValue({ id: 'act-1', kind, inputs: ['contact.id'] } as any);
const run = (output: unknown) => vi.spyOn(integrationService, 'runAction').mockResolvedValue({ runId: 'r', output, durationMs: 1 });

describe('pluginCard', () => {
  it('shows name, data and link, and otherwise the other fields', () => {
    expect(pluginCard({ name: 'Ann', data: 'Gold', link: ' https://crm.example/1 ', other: 1 }, true)).toEqual({ name: 'Ann', content: 'Gold', link: 'https://crm.example/1', sync: true });
    expect(pluginCard({ name: 7, status: 'open' }, false)).toEqual({ name: '7', content: { status: 'open' }, link: '', sync: false });
    expect(pluginCard({ name: 'Ann', data: null }, false).content).toBe('');
    expect(pluginCard('text', false).content).toBe('text');
    expect(pluginCard(null, false).content).toBe('');
  });

  it('opens web links only', () => {
    for (const link of ['javascript:alert(1)', 'data:text/html,x', '/relative', 5]) expect(pluginCard({ link }, false).link).toBe('');
  });
});

describe('pluginService', () => {
  it('stores action ids and no address or key', async () => {
    const create = vi.spyOn(hybridDataProvider.plugins, 'create').mockResolvedValue(plugin);
    await pluginService.createPlugin({ name: 'CRM', actionId: 'act-1', webhookUrl: 'https://a.example', credentialId: 'k' } as any);
    expect(create).toHaveBeenCalledWith({ name: 'CRM', icon: 'Puzzle', actionId: 'act-1', syncActionId: '', scope: 'all', position: 'right-of-name', enabled: true });
    const update = vi.spyOn(hybridDataProvider.plugins, 'update').mockResolvedValue(plugin);
    await pluginService.updatePlugin('p1', { syncActionId: '', enabled: false });
    expect(update).toHaveBeenCalledWith('p1', { syncActionId: '', enabled: false });
  });

  it('fills a card with the values the action asks for', async () => {
    action('read');
    const ran = run({ data: 'Gold' });
    expect(await pluginService.loadCard(plugin, '1@c.us', getUser)).toEqual({ name: '', content: 'Gold', link: '', sync: true });
    expect(ran).toHaveBeenCalledWith('act-1', { contact: { id: '1@c.us' } });
  });

  it('never runs an action that changes data to fill a card', async () => {
    action('write');
    const ran = run({});
    expect((await pluginService.loadCard(plugin, '1@c.us', getUser)).content).toBe(translations.en.cnErrCardWrites);
    expect(ran).not.toHaveBeenCalled();
  });

  it('syncs with the sync action and says why it failed', async () => {
    action('write');
    vi.spyOn(hybridDataProvider.plugins, 'get').mockResolvedValue(plugin);
    const ran = run({});
    await pluginService.syncContact('p1', '1@c.us', getUser);
    expect(ran).toHaveBeenCalledWith('act-2', { contact: { id: '1@c.us' } });
    ran.mockRejectedValue(new APIError('server text', 502, 'INTEGRATION_RUN_FAILED', { type: 'timeout' }, false));
    await expect(pluginService.syncContact('p1', '1@c.us', getUser)).rejects.toThrow(translations.en.cnRun_timeout);
  });
});
