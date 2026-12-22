import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  debugLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
}));

vi.mock('../../src/utils/debug', () => ({ debugLogger: mocks.debugLogger }));

import { APIClient } from '../../src/services/apiClient';

const run = (body: string, callbacks = {}) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200 })));
  const client = new APIClient('https://api.example.test');
  vi.spyOn(client as any, 'getAuthToken').mockReturnValue('token');
  vi.spyOn(client as any, 'requireAccountForAi').mockReturnValue(undefined);
  return Promise.race([
    client.createSSERequest('/user/ai/analyze-conversations', {}, callbacks).then(() => 'resolved', (error) => error),
    new Promise((resolve) => setTimeout(() => resolve('still pending'), 500)),
  ]);
};

describe('SSE error events', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects with the server text and a code', async () => {
    const onError = vi.fn();
    const error: any = await run('event: error\ndata: {"error":"AI analysis failed"}\n\n', { onError });
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('AI analysis failed');
    expect(error.code).toBe('AI_STREAM_ERROR');
    expect(onError).toHaveBeenCalledExactlyOnceWith('AI analysis failed');
  });

  it('settles when the callback throws', async () => {
    const error: any = await run('event: error\ndata: {"error":"AI analysis failed"}\n\n', {
      onError: (text: string) => { throw text; },
    });
    expect(error.message).toBe('AI analysis failed');
  });

  it('does not show or log an event it cannot read', async () => {
    const onError = vi.fn();
    const error: any = await run('event: error\ndata: {"error":"key "synthetic-key""}\n\n', { onError });
    expect(error.code).toBe('AI_STREAM_ERROR');
    expect(JSON.stringify([error.message, onError.mock.calls, mocks.debugLogger.error.mock.calls])).not.toContain('synthetic-key');
  });
});
