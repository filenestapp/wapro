import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError, apiClient } from '../../src/services/apiClient';
import { websocketService } from '../../src/services/websocketService';
import { RUN_FAILURES, integrationErrorText, integrationService } from '../../src/services/integrationService';
import { translations } from '../../src/i18n/translations';

const t = (key: string) => key;
const failure = (status: number, code: number | string, data?: unknown, message = 'server text') => new APIError(message, status, code, data, false);
let request: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  request = vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: [] } as any);
  // Every change empties the kept list of actions.
  await integrationService.deleteAction('none');
  request.mockClear();
});
afterEach(() => vi.restoreAllMocks());

describe('integrationService', () => {
  it('runs and tests over HTTP only, waiting longer than the longest action', async () => {
    request.mockResolvedValue({ code: 0, data: { runId: 'r', output: 1, durationMs: 2 } } as any);
    await integrationService.runAction('act/1', { contact: { phone: '1' } });
    await integrationService.testAction({ connectionId: 'c' } as any, {});
    expect(request.mock.calls).toEqual([
      ['/integrations/actions/act%2F1/run', expect.objectContaining({ method: 'POST', body: { input: { contact: { phone: '1' } } }, skipWebSocket: true })],
      ['/integrations/actions/test', expect.objectContaining({ method: 'POST', body: { action: { connectionId: 'c' }, input: {} }, skipWebSocket: true })],
    ]);
    for (const [, options] of request.mock.calls as any[]) expect(options.timeout).toBeGreaterThan(270_000);
  });

  it('does not send a run again after a lost connection', async () => {
    request.mockRestore();
    vi.spyOn(websocketService, 'isConnected').mockReturnValue(true);
    const socket = vi.spyOn(websocketService, 'request');
    const http = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('lost'));
    vi.spyOn(apiClient, 'getAuthToken').mockReturnValue('synthetic');
    await expect(integrationService.runAction('act-1', {})).rejects.toThrow();
    expect(http).toHaveBeenCalledTimes(1);
    expect(socket).not.toHaveBeenCalled();
  });

  it('takes an answer with another code as a failure', async () => {
    request.mockResolvedValue({ code: 'INTEGRATION_CHANGED', message: 'x' } as any);
    const error = await integrationService.saveConnection({ name: 'A' } as any, 'con-1').catch((err) => err);
    expect(integrationErrorText(error, t)).toBe('cnErrChanged');
  });

  it('keeps the action list for a while and forgets it after a change, a failure or another sign-in', async () => {
    const token = vi.spyOn(apiClient, 'getAuthToken').mockReturnValue('one');
    const lists = () => request.mock.calls.filter(([path, options]: any) => path === '/integrations/actions' && !options.method).length;
    await integrationService.listActions();
    await integrationService.listActions();
    expect(lists()).toBe(1);
    await integrationService.saveAction({} as any);
    await integrationService.listActions();
    expect(lists()).toBe(2);
    token.mockReturnValue('two');
    await integrationService.listActions();
    expect(lists()).toBe(3);
    await integrationService.listActions({ fresh: true });
    expect(lists()).toBe(4);
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(integrationService.listActions({ fresh: true })).rejects.toThrow('offline');
    await expect(integrationService.listActions()).resolves.toEqual([]);
  });

  it('asks again for an action that is not in the kept list', async () => {
    await integrationService.listActions();
    request.mockResolvedValue({ code: 0, data: [{ id: 'new' }] } as any);
    await expect(integrationService.getAction('new')).resolves.toEqual({ id: 'new' });
    await expect(integrationService.getAction('gone')).rejects.toMatchObject({ code: 'INTEGRATION_NOT_FOUND' });
  });
});

describe('integrationErrorText', () => {
  it('has a text of WA Pro for every failure, in every language', () => {
    for (const type of RUN_FAILURES) {
      expect(integrationErrorText(failure(502, 'INTEGRATION_RUN_FAILED', { type }), t)).toBe(`cnRun_${type}`);
      for (const texts of Object.values(translations) as any[]) expect(texts[`cnRun_${type}`]).toBeTruthy();
    }
    expect(integrationErrorText(failure(502, 'INTEGRATION_RUN_FAILED', { type: 'new' }), t)).toBe('cnRunFailed');
    expect(integrationErrorText(failure(402, 'UPGRADE_REQUIRED'), t)).toBe('cnErrPlan');
    expect(integrationErrorText(failure(503, 'INTEGRATION_UNAVAILABLE'), t)).toBe('cnErrUnavailable');
    expect(integrationErrorText(failure(503, 'INTEGRATION_STOPPING'), t)).toBe('cnErrStopping');
    for (const texts of Object.values(translations) as any[]) for (const key of ['cnErrStopping', 'cnErrStoppingFlow', 'cnErrNumberFlow', 'cnRunUnknown']) expect(texts[key]).toBeTruthy();
    expect(integrationErrorText(failure(403, 403), t)).toBe('fpNoPermission');
    expect(integrationErrorText(new TypeError('lost'), t)).toBe('cnErrNoAnswer');
    expect(integrationErrorText(failure(429, 429, { retryAfterSeconds: 7 }), () => 'wait {seconds}')).toBe('wait 7');
    expect(integrationErrorText(failure(400, 400, undefined, 'bad path'), () => 'no: {reason}')).toBe('no: bad path');
  });
});
