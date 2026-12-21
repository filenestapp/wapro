import type { PostMessage, WARequest } from '../types/whatsapp';

const DESKTOP_BRIDGE_CHANNEL = 'WA_PRO_DESKTOP_PANEL_BRIDGE';

export function isDesktopPanelRuntime(): boolean {
  const parameters = new URLSearchParams(window.location.search);
  return parameters.get('desktop') === 'true';
}

export function postMessageToHost(message: PostMessage | WARequest): void {
  if (isDesktopPanelRuntime()) {
    window.postMessage(
      {
        channel: DESKTOP_BRIDGE_CHANNEL,
        type: 'PANEL_TO_HOST',
        message,
      },
      window.location.origin
    );
    return;
  }

  window.parent.postMessage(message, '*');
}
