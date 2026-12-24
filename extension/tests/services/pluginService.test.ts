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

  it('shows the other cards when one takes too long', async () => {
    vi.useFakeTimers();
    try {
      action('read');
      vi.spyOn(integrationService, 'runAction').mockImplementation((id) => (
        id === 'slow' ? new Promise(() => {}) : Promise.resolve({ runId: 'r', output: 'Gold', durationMs: 1 })
      ) as any);
      const cards = pluginService.loadCards([{ ...plugin, actionId: 'slow' }, plugin], '1@c.us', getUser);
      await vi.advanceTimersByTimeAsync(9_000);
      expect((await cards).map(({ content }) => content)).toEqual([translations.en.cnErrCardSlow, 'Gold']);
    } finally {
      vi.useRealTimers();
      (pluginService as any).cardRuns = 0;
    }
  });

  it('runs four cards at once and starts none that is out of time', async () => {
    vi.useFakeTimers();
    try {
      action('read');
      const ends: (() => void)[] = [];
      const ran = vi.spyOn(integrationService, 'runAction').mockImplementation(() => new Promise((resolve) => {
        ends.push(() => resolve({ runId: 'r', output: 'Gold', durationMs: 1 }));
      }));
      const cards = pluginService.loadCards(Array(6).fill(plugin), '1@c.us', getUser);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(ran).toHaveBeenCalledTimes(4);
      ends[0]();
      await vi.advanceTimersByTimeAsync(0);
      expect(ran).toHaveBeenCalledTimes(5);
      await vi.advanceTimersByTimeAsync(8_000);
      expect((await cards).map(({ content }) => content)).toEqual(['Gold', ...Array(5).fill(translations.en.cnErrCardSlow)]);

      ends.forEach((end) => end());
      await vi.advanceTimersByTimeAsync(0);
      expect(ran).toHaveBeenCalledTimes(5);
      const next = pluginService.loadCard(plugin, '1@c.us', getUser);
      await vi.advanceTimersByTimeAsync(0);
      ends.at(-1)!();
      expect((await next).content).toBe('Gold');
    } finally {
      vi.useRealTimers();
    }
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
