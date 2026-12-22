import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  debugLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
}));

vi.mock('../../src/utils/debug', () => ({ debugLogger: mocks.debugLogger, default: mocks.debugLogger }));
vi.mock('../../src/services/whatsapp', () => ({ default: {} }));

import { aiChatService } from '../../src/services/aiChatService';
import { apiClient } from '../../src/services/apiClient';

const request = { contacts: [], messageCount: 0, promptId: 'p', promptName: 'n', promptContent: 'c', messages: [] };
const encoder = new TextEncoder();

/** A response whose stream sends the given parts and then stays open or closes. */
const streamOf = (parts: string[], close: boolean) => new Response(new ReadableStream({
  start(controller) {
    parts.forEach((part) => controller.enqueue(encoder.encode(part)));
    if (close) controller.close();
  },
}), { status: 200 });

const START = 'event: start\ndata: {}\n\n';
const CHUNK = 'event: chunk\ndata: first part\n\n';
const HEARTBEAT = 'event: heartbeat\ndata: {}\n\n';
const END = 'event: end\ndata: {}\n\n';

describe('AI analysis requests', () => {
  const paywall = vi.fn();
  const onPaywall = (event: Event) => paywall((event as CustomEvent).detail);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(apiClient as any, 'getAuthToken').mockReturnValue('token');
    vi.spyOn(apiClient as any, 'requireAccountForAi').mockReturnValue(undefined);
    window.addEventListener('billing:paywall-required', onPaywall);
  });

  afterEach(() => {
    window.removeEventListener('billing:paywall-required', onPaywall);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('completes on the end event', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start: (controller) => [START, CHUNK, END].forEach((part) => controller.enqueue(encoder.encode(part))),
      cancel,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200 })));
    const onEnd = vi.fn();
    await aiChatService.analyzeConversations(request, { onEnd });
    expect(onEnd).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  });

  it('stays complete when the end callback throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamOf([START, CHUNK, END], true)));
    const onError = vi.fn();
    await aiChatService.analyzeConversations(request, { onEnd: () => { throw new Error('callback'); }, onError });
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports a refused request even when the error callback throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 504 })));
    await expect(aiChatService.analyzeConversations(request, { onError: () => { throw new Error('callback'); } }))
      .rejects.toMatchObject({ status: 504 });
  });

  it('gives up after the overall limit although heartbeats continue', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, { signal }) => new Response(new ReadableStream({
      start(controller) {
        const beat = setInterval(() => controller.enqueue(encoder.encode(HEARTBEAT)), 10_000);
        signal.addEventListener('abort', () => {
          clearInterval(beat);
          controller.error(new DOMException('aborted', 'AbortError'));
        });
      },
    }), { status: 200 })));
    const settled = vi.fn();
    aiChatService.analyzeConversations(request).then(() => settled('completed'), (error) => settled(error.code));

    await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith('STREAM_INTERRUPTED');
  });

  it('fails when the stream closes before the end event', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamOf([START, CHUNK], true)));
    const onChunk = vi.fn();
    const onEnd = vi.fn();
    await expect(aiChatService.analyzeConversations(request, { onChunk, onEnd })).rejects.toMatchObject({ code: 'STREAM_INTERRUPTED' });
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('first part');
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('fails when the connection breaks while reading', async () => {
    const broken = new Response(new ReadableStream({ pull: (controller) => controller.error(new TypeError('network error')) }), { status: 200 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(broken));
    await expect(aiChatService.analyzeConversations(request)).rejects.toMatchObject({ code: 'STREAM_INTERRUPTED' });
  });

  it('fails after a minute of silence, and only then', async () => {
    vi.useFakeTimers();
    let stream!: ReadableStreamDefaultController;
    const body = new ReadableStream({ start: (controller) => { stream = controller; } });
    const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const settled = vi.fn();
    aiChatService.analyzeConversations(request).then(() => settled('completed'), (error) => settled(error.code));

    stream.enqueue(encoder.encode(START));
    await vi.advanceTimersByTimeAsync(50_000);
    stream.enqueue(encoder.encode(HEARTBEAT));
    await vi.advanceTimersByTimeAsync(50_000);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(settled).toHaveBeenCalledExactlyOnceWith('STREAM_INTERRUPTED');
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  const quota = () => new Response(JSON.stringify({
    code: 'AI_QUOTA_EXCEEDED', feature: 'ai.analyze_conversations', remaining: 0, limit: 50, message: 'Monthly AI credits limit reached.',
  }), { status: 429, headers: { 'content-type': 'application/json' } });

  it('opens the upgrade dialog once when the quota is used up', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(quota()));
    await expect(aiChatService.analyzeConversations(request)).rejects.toMatchObject({ status: 429, code: 'AI_QUOTA_EXCEEDED' });
    expect(paywall).toHaveBeenCalledTimes(1);
    expect(paywall.mock.calls[0][0]).toMatchObject({ code: 'AI_QUOTA_EXCEEDED', feature: 'ai.analyze_conversations', remaining: 0, limit: 50 });
  });

  it('does not open the upgrade dialog for an ordinary rate limit', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"code":429,"message":"Too many requests"}', { status: 429 })));
    await expect(aiChatService.analyzeConversations(request)).rejects.toThrow('429');
    expect(paywall).not.toHaveBeenCalled();
  });
});
