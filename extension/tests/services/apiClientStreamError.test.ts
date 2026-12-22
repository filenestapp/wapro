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

  it.each([
    'AI request timed out',
    'AI service rate limit reached',
    'AI service authentication failed',
    'AI service server error',
    'AI service network error',
    'AI analysis failed',
  ])('rejects with the server text and a code: %s', async (text) => {
    const onError = vi.fn();
    const error: any = await run(`event: error\ndata: {"error":"${text}"}\n\n`, { onError });
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(text);
    expect(error.code).toBe('AI_STREAM_ERROR');
    expect(onError).toHaveBeenCalledExactlyOnceWith(text);
  });

  it('keeps report text that only starts like the error of an older server', async () => {
    const onChunk = vi.fn();
    await run('event: chunk\ndata: event:error\\ndata: is how a failure looks\n\nevent: end\ndata: {}\n\n', { onChunk });
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('event:error\ndata: is how a failure looks');
  });

  it('settles when the callback throws', async () => {
    const error: any = await run('event: error\ndata: {"error":"AI analysis failed"}\n\n', {
      onError: (text: string) => { throw text; },
    });
    expect(error.message).toBe('AI analysis failed');
  });

  it.each([
    '{"error":"key "synthetic-key""}',
    '{"error":"key synthetic-key"}',
    '{"error":{"message":"synthetic-key"}}',
    '{"error":"failed\nevent: chunk\ndata: synthetic-key"}',
    '{"error":"failed\nevent: synthetic-key\ndata: x"}',
  ])('does not pass on or log the provider text of an older server: %s', async (data) => {
    const onError = vi.fn();
    const onChunk = vi.fn();
    const error: any = await run(
      'event: chunk\ndata: first part\n\n' +
      'event: chunk\ndata: event:error\\ndata:{"message":"synthetic-key","type":"API_ERROR"}\\n\\n\n\n' +
      `event: error\ndata: ${data}\n\n`, { onError, onChunk });
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('first part');
    expect(error.message).toBe('AI analysis failed');
    expect(error.code).toBe('AI_STREAM_ERROR');
    expect(JSON.stringify([error.message, onError.mock.calls, Object.values(mocks.debugLogger).map((log) => log.mock.calls)])).not.toContain('synthetic-key');
  });
});
