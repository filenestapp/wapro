'use strict';

const { ipcRenderer } = require('electron');

const DESKTOP_BRIDGE_CHANNEL = 'WA_PRO_DESKTOP_PANEL_BRIDGE';
const PANEL_MESSAGE_CHANNEL = 'wa-pro:host-to-panel';
const PANEL_TO_HOST_CHANNEL = 'wa-pro:panel-to-host';
const ZOOM_CHANGED_CHANNEL = 'wa-pro:zoom-changed';

// Keep zoom changes made while the panel has focus in sync with WhatsApp.
window.addEventListener('resize', () => ipcRenderer.send(ZOOM_CHANGED_CHANNEL));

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

ipcRenderer.on(PANEL_MESSAGE_CHANNEL, (_event, message) => {
  if (!message || typeof message !== 'object') {
    return;
  }

  window.postMessage(message, window.location.origin);
});
