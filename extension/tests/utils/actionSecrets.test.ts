import { afterEach, describe, expect, it, vi } from 'vitest';
import { restoreFlowTokens, withoutFlowTokens } from '../../src/utils/actionSecrets';
import { remoteDataProvider } from '../../src/services/dataProvider';
import { apiClient } from '../../src/services/apiClient';

const flow = (webhookUrl = 'https://a.example/hook') => ({
  actionType: 'webhook',
  webhookUrl,
  token: 'top-secret',
  workflowGraph: {
    nodes: [{ id: 'start' }, { id: 'call', data: { webhookUrl, token: 'node-secret' } }],
    edges: [],
  },
});

describe('flow tokens', () => {
  afterEach(() => vi.restoreAllMocks());

  it('come back after a round trip through the cloud', () => {
    const local = JSON.stringify(flow());
    const cloud = withoutFlowTokens(local);
    expect(cloud).not.toContain('secret');
    expect(JSON.parse(restoreFlowTokens(cloud, local))).toEqual(flow());
  });

  it('are not sent to a changed address or added next to a saved key', () => {
    const moved = withoutFlowTokens(JSON.stringify(flow('https://b.example/hook')));
    expect(restoreFlowTokens(moved, flow())).toBe(moved);
    const keyed = JSON.stringify({ webhookUrl: 'https://a.example/hook', credentialId: 'key' });
    expect(restoreFlowTokens(keyed, flow())).toBe(keyed);
  });

  it('leaves other actions exactly as they were', () => {
    for (const value of ['', 'reply', '{broken', '{"a": 1}', undefined, null]) {
      expect(withoutFlowTokens(value)).toBe(value);
      expect(restoreFlowTokens(value, flow())).toBe(value);
    }
  });

  it('are left out when a flow is created or updated in the cloud', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: { id: '1' } } as any);
    await remoteDataProvider.actions.create({ name: 'a', action: flow() } as any);
    await remoteDataProvider.actions.update('1', { action: JSON.stringify(flow()) } as any);
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(request.mock.calls)).toContain('a.example');
    expect(JSON.stringify(request.mock.calls)).not.toContain('secret');
  });
});
