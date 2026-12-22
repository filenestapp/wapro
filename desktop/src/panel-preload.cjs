'use strict';

const { ipcRenderer } = require('electron');

const DESKTOP_BRIDGE_CHANNEL = 'WA_PRO_DESKTOP_PANEL_BRIDGE';
const PANEL_MESSAGE_CHANNEL = 'wa-pro:host-to-panel';
const PANEL_TO_HOST_CHANNEL = 'wa-pro:panel-to-host';
const ZOOM_CHANGED_CHANNEL = 'wa-pro:zoom-changed';
const GOOGLE_OAUTH_CHANNEL = 'wa-pro:google-oauth';
const GOOGLE_OAUTH_CANCEL_CHANNEL = 'wa-pro:google-oauth-cancel';
const GOOGLE_OAUTH_STATUS_CHANNEL = 'wa-pro:google-oauth-status';

// Keep zoom changes made while the panel has focus in sync with WhatsApp.
window.addEventListener('resize', () => ipcRenderer.send(ZOOM_CHANGED_CHANNEL));

// Google sign-in: the panel asks, the main process runs the system-browser flow and the result
// goes back to the panel under the same request id. Only the panel's top-level document may ask.
const isOwnTopLevelMessage = (event) =>
  window.top === window &&
  event.source === window &&
  event.origin === window.location.origin &&
  event.data?.channel === DESKTOP_BRIDGE_CHANNEL;

const isRequestId = (value) => typeof value === 'string' && value.length >= 8 && value.length <= 128;

window.addEventListener('message', async (event) => {
  if (!isOwnTopLevelMessage(event) || !isRequestId(event.data.requestId)) return;
  const { requestId } = event.data;
  if (event.data.type === 'GOOGLE_OAUTH_STATUS_REQUEST') {
    let result;
    try {
      const reply = await ipcRenderer.invoke(GOOGLE_OAUTH_STATUS_CHANNEL);
      result = {
        ok: reply?.ok === true,
        configured: reply?.ok === true && reply?.configured === true,
      };
    } catch {
      result = { ok: false, configured: false };
    }
    window.postMessage(
      { channel: DESKTOP_BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId, ...result },
      window.location.origin
    );
    return;
  }
  if (event.data.type === 'GOOGLE_OAUTH_CANCEL') {
    ipcRenderer.send(GOOGLE_OAUTH_CANCEL_CHANNEL, { requestId });
    return;
  }
  if (event.data.type !== 'GOOGLE_OAUTH_REQUEST') return;

  const loginHint = typeof event.data.loginHint === 'string' ? event.data.loginHint.slice(0, 254) : undefined;
  let result;
  try {
    result = await ipcRenderer.invoke(GOOGLE_OAUTH_CHANNEL, { loginHint, requestId });
  } catch {
    result = { ok: false, error: 'failed' };
  }
  window.postMessage(
    { channel: DESKTOP_BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_RESULT', requestId, ...result },
    window.location.origin
  );
});

window.addEventListener('message', (event) => {
  if (
    event.source !== window ||
    event.origin !== window.location.origin ||
    event.data?.channel !== DESKTOP_BRIDGE_CHANNEL ||
    event.data?.type !== 'PANEL_TO_HOST' ||
    !event.data.message ||
    typeof event.data.message !== 'object'
  ) {
    return;
  }

  ipcRenderer.send(PANEL_TO_HOST_CHANNEL, event.data.message);
});

// Google sign-in messages belong to the panel itself; the host page may not send them.
const GOOGLE_OAUTH_TYPES = new Set([
  'GOOGLE_OAUTH_REQUEST',
  'GOOGLE_OAUTH_CANCEL',
  'GOOGLE_OAUTH_RESULT',
  'GOOGLE_OAUTH_STATUS_REQUEST',
  'GOOGLE_OAUTH_STATUS_RESULT',
]);

ipcRenderer.on(PANEL_MESSAGE_CHANNEL, (_event, message) => {
  if (
    !message ||
    typeof message !== 'object' ||
    GOOGLE_OAUTH_TYPES.has(message.type) ||
    message.channel === DESKTOP_BRIDGE_CHANNEL
  ) {
    return;
  }

  window.postMessage(message, window.location.origin);
});
