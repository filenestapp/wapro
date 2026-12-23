import { afterEach, describe, expect, it, vi } from 'vitest';
import { flowListItem, importedFlowAction, restoreFlowTokens, withoutFlowTokens } from '../../src/utils/actionSecrets';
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

  it('are only put back in the same step with a real address', () => {
    const node = (id?: string, data: any = {}) => ({ workflowGraph: { nodes: [{ id, data }] } });
    const same = (remote: any, local: any) => {
      for (const restore of [restoreFlowTokens, importedFlowAction]) expect(restore(remote, local)).toBe(remote);
    };
    same({ method: 'POST' }, { token: 'top-secret' });
    for (const webhookUrl of ['', '  ', true]) same({ webhookUrl }, { webhookUrl, token: 'top-secret' });
    same(node(undefined, { webhookUrl: 'https://a.example/hook' }), flow());
    same(node(undefined, { webhookUrl: 'https://a.example/hook' }), node(undefined, { webhookUrl: 'https://a.example/hook', token: 'x' }));
    same(node('call', []), flow());
    same(node('call', 'text'), flow());
  });

  it('and saved key choices in a file give way to those of this device, step by step', () => {
    const local: any = flow();
    local.workflowGraph.nodes[1].data = { webhookUrl: 'https://a.example/hook', credentialId: 'mine' };
    const file: any = flow();
    delete file.token;
    file.credentialId = 'theirs';
    file.workflowGraph.nodes[1].data = { webhookUrl: 'https://a.example/hook', credentialId: 'theirs' };
    expect(importedFlowAction(file, local)).toEqual(local);
    expect(JSON.stringify(importedFlowAction(file, null))).not.toContain('theirs');
  });

  it('and everything else the page does not use stay out of the flow list', () => {
    const action = { ...flow(), contextCount: 5, nextWorkflowId: 'next', credentialId: 'key', messageContent: 'Hi' };
    const item: any = { id: '1', name: 'A', icon: 'i', label: 'frontend', checked: 1, isDefault: false, priority: 2, description: 'd', userId: 7 };
    const listed = { id: '1', name: 'A', icon: 'i', label: 'frontend', checked: 1, isDefault: false, priority: 2 };
    expect(flowListItem({ ...item, action } as any)).toEqual({ ...listed, action: { contextCount: 5, nextWorkflowId: 'next' } });
    expect(flowListItem({ ...item, action: JSON.stringify(action) }).action).toBe('{"contextCount":5,"nextWorkflowId":"next"}');
    expect(flowListItem({ ...item, action: 'reply' }).action).toBe('');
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
