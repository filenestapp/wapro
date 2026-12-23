import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webhookService } from '../../src/services/webhookService';
import { credentialService } from '../../src/services/credentialService';
import { pluginService } from '../../src/services/pluginService';
import { hybridDataProvider } from '../../src/services/dataProvider';
import { apiClient } from '../../src/services/apiClient';

describe('webhookService', () => {
  let request: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {}, message: 'Success' } as any);
    vi.spyOn(apiClient, 'getAuthToken').mockReturnValue('login');
  });
  afterEach(() => vi.restoreAllMocks());

  const withCredential = (auth: any) =>
    vi.spyOn(credentialService, 'getCredentialAuth').mockResolvedValue(auth);
  const sent = () => request.mock.calls[0] as [string, any];

  it.each([
    ['https://a.example/hook', 'https://a.example/hook?api_key=a%26b'],
    ['https://a.example/hook?x=1', 'https://a.example/hook?x=1&api_key=a%26b'],
    ['https://a.example/hook?', 'https://a.example/hook?api_key=a%26b'],
    ['https://a.example/hook?api_key=old&x=1&api%5Fkey=older', 'https://a.example/hook?x=1&api_key=a%26b'],
    ['https://a.example/hook?q=a+b%20c&api_key2=1', 'https://a.example/hook?q=a+b%20c&api_key2=1&api_key=a%26b'],
    ['https://a.example/hook?x=1#top', 'https://a.example/hook?x=1&api_key=a%26b#top'],
  ])('sends an API key kept in the address of %s', async (url, expected) => {
    withCredential({ type: 'apiKey', value: 'a&b', query: { api_key: 'a&b' } });
    await webhookService.callWebhook({ url, credentialId: 'key', body: {}, suppressErrorToast: true });
    const [path, options] = sent();
    expect(path).toBe('/proxy');
    expect(options.body.url).toBe(expected);
    expect(options.suppressErrorToast).toBe(true);
  });

  it('sends the Zoho token only to the Zoho endpoint, over HTTP', async () => {
    withCredential({ type: 'bearer', value: 'Bearer zoho', headers: { Authorization: 'Bearer zoho' } });
    await webhookService.callWebhook({ url: '/user/plugin/zoho?contactId=1', method: 'GET', credentialId: 'key' });
    expect(sent()[1]).toMatchObject({ headers: { 'X-Zoho-Auth-Token': 'zoho' }, skipWebSocket: true });

    request.mockClear();
    for (const url of ['/user/plugin/zoho-other', '/user/other?next=/user/plugin/zoho']) {
      await webhookService.callWebhook({ url, method: 'GET', credentialId: 'key' });
    }
    for (const [, options] of request.mock.calls as any[]) {
      expect(options.headers).toEqual({});
      expect(options.skipWebSocket).toBeUndefined();
    }
  });

  it('lets the server explain a missing Zoho key', async () => {
    vi.spyOn(credentialService, 'getCredentialAuth').mockRejectedValue(new Error('Credential not found'));
    await webhookService.callWebhook({ url: '/user/plugin/zoho', method: 'GET', credentialId: 'gone' });
    expect(sent()[1].headers).toEqual({});
  });

  it('adds the known phone of a hidden-number chat for WA Pro endpoints only', async () => {
    vi.spyOn(hybridDataProvider.contacts, 'get').mockResolvedValue({ contactInfo: { phone: '6581234567' } } as any);
    const plugin = (webhookUrl: string) => ({ webhookUrl }) as any;
    await pluginService.callPluginWebhook(plugin('/user/plugin/zoho?dc=eu'), '99@lid');
    await pluginService.callPluginWebhook(plugin('/user/plugin/zoho'), '6581234567@c.us');
    await pluginService.callPluginWebhook(plugin('https://a.example/card'), '99@lid');
    const calls = request.mock.calls as any[];
    expect(calls[0][0]).toBe('/user/plugin/zoho?dc=eu&contactId=99%40lid&phone=6581234567');
    expect(calls[1][0]).toBe('/user/plugin/zoho?contactId=6581234567%40c.us');
    expect(calls[2][1].body.url).toBe('https://a.example/card?contactId=99%40lid');
  });

  it('reports a plugin that did not accept the contact', async () => {
    vi.spyOn(pluginService, 'getPlugin').mockResolvedValue({ webhookUrl: '/user/plugin/zoho' } as any);
    request.mockResolvedValue({ code: 409, message: 'Several contacts match' } as any);
    await expect(pluginService.syncToPlugin('crm', {}, null)).rejects.toThrow('Several contacts match');
    expect(request).toHaveBeenLastCalledWith('/user/plugin/zoho', expect.objectContaining({ suppressErrorToast: true }));
    request.mockResolvedValue({ code: 500 } as any);
    await expect(pluginService.syncToPlugin('crm', {}, null)).rejects.toThrow(/^$/);
    request.mockResolvedValue(null as any);
    await expect(pluginService.syncToPlugin('crm', {}, null)).rejects.toThrow(/^$/);
    request.mockResolvedValue({ code: 0, data: {}, message: 'Success' } as any);
    await expect(pluginService.syncToPlugin('crm', {}, null)).resolves.toMatchObject({ code: 0 });
  });
});
