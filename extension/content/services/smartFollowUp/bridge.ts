// The content script has no access to the page's WA-JS instance.
export function followUpEvent(event: MessageEvent, frame: HTMLIFrameElement | null) {
  const desktop = document.documentElement.dataset.waProDesktop === 'true'
  const target = desktop ? window : frame?.contentWindow
  if (!target || event.source !== target) return
  const origin = desktop ? window.location.origin : 'chrome-extension://' + chrome.runtime.id
  if (event.origin !== origin) return
  const { requestId, payload } = event.data
  if (!requestId || !payload) return
  const { port1, port2 } = new MessageChannel()
  const timer = setTimeout(() => port1.close(), 15000)
  port1.onmessage = ({ data }) => {
    clearTimeout(timer)
    port1.close()
    const message = { type: 'SMART_FOLLOW_UP_RESULT', requestId, ...data }
    if (desktop) window.postMessage({ channel: 'WA_PRO_DESKTOP_BRIDGE', type: 'PANEL_MESSAGE', message }, origin)
    else if (frame?.contentWindow === target) target.postMessage(message, origin)
  }
  window.postMessage({ type: 'SMART_FOLLOW_UP_HOST' }, window.location.origin, [port2])
  port1.postMessage(payload)
}
