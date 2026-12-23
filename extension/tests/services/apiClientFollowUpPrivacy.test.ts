import { afterEach, expect, it, vi } from 'vitest';
import { APIClient } from '../../src/services/apiClient';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['/user/ai/follow-up/analyze', 0],
  ['/user/ai/translator', 1],
])('posts the answer of %s to the window %i times', async (path, times) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"code":0,"data":{"action":"Pack the order"}}', {
    status: 200, headers: { 'content-type': 'application/json' },
  })));
  const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const client = new APIClient('https://api.example.test');
  client.setAuthToken('token');
  const answer = await client.request(path, { method: 'POST', skipWebSocket: true, skipTokenRefresh: true, body: {} });
  expect(answer.data).toEqual({ action: 'Pack the order' });
  expect(post).toHaveBeenCalledTimes(times);
  post.mockRestore();
});
