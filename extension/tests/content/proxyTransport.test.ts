import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { postMessageToHost } from '../../src/utils/desktopPanelBridge';

let proxy: ApiProxyService;

beforeEach(() => { proxy = new ApiProxyService(); });

afterEach(() => {
  proxy.cleanup();
  delete document.documentElement.dataset.waProDesktop;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('rejects an unavailable iframe and forwards transferables to the selected window', async () => {
  await expect(proxy.sendToIframe({ type: 'TEST' })).rejects.toThrow('Iframe not available');
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const target = frame.contentWindow!;
  const send = vi.spyOn(target, 'postMessage').mockImplementation(() => {});
  const payload = [new ArrayBuffer(2)];
  const pending = proxy.setIframe(frame).sendToIframe({ type: 'TEST', requestId: 'first' }, payload);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'first' }), '*', payload);
  window.dispatchEvent(new MessageEvent('message', { source: target, data: { type: 'API_RESPONSE', requestId: 'first' } }));
  await expect(pending).resolves.toMatchObject({ requestId: 'first' });
});

it('routes an unframed desktop request through the panel bridge', async () => {
  document.documentElement.dataset.waProDesktop = 'true';
  const send = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const pending = proxy.sendToIframe({ type: 'TEST', requestId: 'desktop' });
  expect(send).toHaveBeenCalledWith({
    channel: 'WA_PRO_DESKTOP_BRIDGE', type: 'PANEL_MESSAGE',
    message: expect.objectContaining({ requestId: 'desktop' }),
  }, window.location.origin);
  window.dispatchEvent(new MessageEvent('message', { source: window, data: { type: 'API_RESPONSE', requestId: 'desktop' } }));
  await expect(pending).resolves.toMatchObject({ requestId: 'desktop' });
});

it('preserves numeric request IDs when the panel forwards a host message', () => {
  const send = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
  postMessageToHost({ type: 'TEST', requestId: 17 });
  expect(send).toHaveBeenCalledWith({ type: 'TEST', requestId: 17 }, '*');
});
