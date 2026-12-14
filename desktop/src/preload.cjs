'use strict';

const { ipcRenderer } = require('electron');

const BRIDGE_CHANNEL = 'WA_PRO_DESKTOP_BRIDGE';
const SCREENSHOT_CHANNEL = 'wa-pro:capture-page';
const PANEL_MESSAGE_CHANNEL = 'wa-pro:host-to-panel';
const PANEL_TO_HOST_DELIVERY_CHANNEL = 'wa-pro:panel-to-host-delivery';
const PANEL_VIEW_STATE_CHANNEL = 'wa-pro:panel-view-state';
const ZOOM_CHANGED_CHANNEL = 'wa-pro:zoom-changed';
const WHATSAPP_ORIGIN = 'https://web.whatsapp.com';
const activeRequests = new Set();

function markDesktopRuntime() {
  const root = document.documentElement;
  if (root) {
    root.dataset.waProDesktop = 'true';
    return;
  }

  const observer = new MutationObserver(() => {
    if (!document.documentElement) {
      return;
    }

    document.documentElement.dataset.waProDesktop = 'true';
    observer.disconnect();
  });

  observer.observe(document, { childList: true, subtree: true });
}

function isValidRequestId(requestId) {
  return (
    typeof requestId === 'string' &&
    requestId.length >= 8 &&
    requestId.length <= 128
  );
}

function postResponse(requestId, result) {
  window.postMessage(
    {
      channel: BRIDGE_CHANNEL,
      type: 'CAPTURE_SCREENSHOT_RESPONSE',
      requestId,
      ...result,
    },
    WHATSAPP_ORIGIN
  );
}

markDesktopRuntime();

// Native zoom menu actions also resize the CSS viewport. Notify the host
// without replacing native menu roles or keyboard shortcuts.
window.addEventListener('resize', () => ipcRenderer.send(ZOOM_CHANGED_CHANNEL));

window.addEventListener('message', async (event) => {
  if (
    event.source !== window ||
    event.origin !== WHATSAPP_ORIGIN ||
    event.data?.channel !== BRIDGE_CHANNEL
  ) {
    return;
  }

  if (
    event.data.type === 'PANEL_MESSAGE' &&
    event.data.message &&
    typeof event.data.message === 'object'
  ) {
    ipcRenderer.send(PANEL_MESSAGE_CHANNEL, event.data.message);
    return;
  }

  if (event.data.type === 'PANEL_VIEW_STATE') {
    ipcRenderer.send(PANEL_VIEW_STATE_CHANNEL, {
      visible: event.data.visible === true,
      bounds: event.data.bounds,
    });
    return;
  }

  if (
    event.data.type !== 'CAPTURE_SCREENSHOT_REQUEST' ||
    !isValidRequestId(event.data.requestId)
  ) {
    return;
  }

  const { requestId } = event.data;
  if (activeRequests.has(requestId) || activeRequests.size >= 1) {
    return;
  }

  activeRequests.add(requestId);

  try {
    const dataUrl = await ipcRenderer.invoke(SCREENSHOT_CHANNEL);
    postResponse(requestId, { success: true, dataUrl });
  } catch (error) {
    postResponse(requestId, {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    activeRequests.delete(requestId);
  }
});

ipcRenderer.on(PANEL_TO_HOST_DELIVERY_CHANNEL, (_event, message) => {
  if (!message || typeof message !== 'object') {
    return;
  }

  window.postMessage(message, WHATSAPP_ORIGIN);
});
