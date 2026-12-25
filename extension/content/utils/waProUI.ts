// Shared look for everything WA Pro adds inside the WhatsApp page.
// Grape marks WA Pro, WhatsApp keeps its own green. Colours follow
// WhatsApp's light or dark theme, detected at runtime.

const STYLE_ID = 'wa-pro-ui-styles';
const THEME_ATTR = 'data-wa-pro-theme';

let themeObserver: MutationObserver | null = null;

function parseRgb(color: string): [number, number, number, number] | null {
  const match = color.match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1].split(',').map((p) => parseFloat(p.trim()));
  const [r, g, b] = parts;
  const a = parts.length > 3 ? parts[3] : 1;
  if ([r, g, b].some((v) => Number.isNaN(v))) return null;
  return [r, g, b, a];
}

function backgroundLuminance(start: Element | null): number | null {
  let el: Element | null = start;
  while (el) {
    const rgb = parseRgb(getComputedStyle(el).backgroundColor);
    if (rgb && rgb[3] > 0.5) {
      const [r, g, b] = rgb;
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    el = el.parentElement;
  }
  return null;
}

export function isWhatsAppDark(): boolean {
  const html = document.documentElement;
  const body = document.body;
  if (html.classList.contains('dark') || body?.classList.contains('dark')) return true;
  if (html.classList.contains('light') || body?.classList.contains('light')) return false;
  const probe = document.querySelector('#main header') || document.querySelector('#app > div');
  const luminance = backgroundLuminance(probe);
  if (luminance !== null) return luminance < 0.4;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function refreshWAProTheme(): void {
  const theme = isWhatsAppDark() ? 'dark' : 'light';
  if (document.documentElement.getAttribute(THEME_ATTR) !== theme) {
    document.documentElement.setAttribute(THEME_ATTR, theme);
  }
}

function watchTheme(): void {
  if (themeObserver) return;
  themeObserver = new MutationObserver(() => refreshWAProTheme());
  const options = { attributes: true, attributeFilter: ['class'] };
  themeObserver.observe(document.documentElement, options);
  if (document.body) themeObserver.observe(document.body, options);
}

// Use WhatsApp's own font stack so WA Pro text matches the page.
function syncFont(): void {
  const family = document.body ? getComputedStyle(document.body).fontFamily : '';
  if (family) document.documentElement.style.setProperty('--wapro-font', family);
}

export function createWAProMark(): HTMLImageElement {
  const mark = document.createElement('img');
  mark.className = 'wa-pro-mark';
  mark.src = chrome.runtime.getURL('assets/icon.svg');
  mark.alt = '';
  mark.title = 'WA Pro';
  mark.draggable = false;
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

export function ensureWAProUI(): void {
  refreshWAProTheme();
  watchTheme();
  syncFont();
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = WA_PRO_UI_CSS;
  document.head.appendChild(style);
}

const WA_PRO_UI_CSS = `
:root {
  --wapro-grape: #5B3BEA;
  --wapro-grape-hover: #4A2BC9;
  --wapro-grape-text: #5B3BEA;
  --wapro-tint: #F3F0FF;
  --wapro-tint-strong: #E8E2FF;
  --wapro-line: #D0C5FF;
  --wapro-text: #16132B;
  --wapro-mute: #6B6882;
  --wapro-surface: #FFFFFF;
  --wapro-strip: #FAF9FF;
  --wapro-border: #E7E5EE;
  --wapro-hover: rgba(22, 19, 43, 0.06);
  --wapro-sun: #FFCB47;
  --wapro-leaf: #149A55;
  --wapro-danger: #B42318;
  --wapro-shadow: 0 8px 24px rgba(22, 19, 43, 0.14);
  --wapro-font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
html[data-wa-pro-theme="dark"] {
  --wapro-grape-text: #B9A8FF;
  --wapro-tint: rgba(124, 99, 247, 0.20);
  --wapro-tint-strong: rgba(124, 99, 247, 0.32);
  --wapro-line: rgba(159, 140, 255, 0.38);
  --wapro-text: #E9EDEF;
  --wapro-mute: #8F9A9F;
  --wapro-surface: #1F2222;
  --wapro-strip: #161818;
  --wapro-border: #2A2D2D;
  --wapro-hover: rgba(233, 237, 239, 0.08);
  --wapro-leaf: #21C063;
  --wapro-danger: #F97066;
  --wapro-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}

/* Masked SVG icons used by WA Pro buttons; colour comes from the element. */
.wa-plus-icon {
  display: inline-block;
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  vertical-align: middle;
  background-color: currentColor;
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-position: center;
  -webkit-mask-size: contain;
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
}

/* ---------- Entry tile in WhatsApp's left nav rail ---------- */
.wa-pro-rail-slot {
  display: flex;
  justify-content: center;
  padding: 6px 0;
}
.wa-pro-rail-tile {
  position: relative;
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 12px;
  padding: 0;
  background: var(--wapro-surface);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color .15s ease, transform .15s ease;
}
.wa-pro-rail-tile:hover { background: var(--wapro-tint); }
.wa-pro-rail-tile:active { transform: scale(0.96); }
.wa-pro-rail-tile:focus-visible { outline: 2px solid var(--wapro-grape-text); outline-offset: 3px; }
.wa-pro-rail-tile[aria-expanded="true"] { box-shadow: 0 0 0 2px var(--wapro-line); }
.wa-pro-rail-tile.is-floating {
  position: fixed;
  left: 12px;
  bottom: 16px;
  z-index: 10000;
  box-shadow: var(--wapro-shadow);
}
.wa-pro-badge {
  position: absolute;
  top: -5px;
  right: -6px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  box-sizing: border-box;
  border-radius: 999px;
  background: var(--wapro-sun);
  color: #16132B;
  font: 700 11px/18px var(--wapro-font);
  text-align: center;
  display: none;
}
.wa-pro-badge.is-late { background: #F04438; color: #fff; }
.wa-pro-badge.is-visible { display: block; }
.wa-pro-status-dot {
  position: absolute;
  bottom: -2px;
  right: -2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--wapro-leaf);
  border: 2px solid var(--wapro-surface);
  display: none;
}
.wa-pro-rail-tile.is-auto-on .wa-pro-status-dot { display: block; }
.wa-pro-rail-tile.is-replying .wa-pro-status-dot { animation: wa-pro-pulse 1.2s ease-in-out infinite; }
@keyframes wa-pro-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.35); } }

/* ---------- Customer strip under the chat header ---------- */
.wa-pro-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 4px 16px;
  box-sizing: border-box;
  background: var(--wapro-strip);
  border-bottom: 1px solid var(--wapro-border);
  color: var(--wapro-mute);
  font: 400 12.5px/1.2 var(--wapro-font);
  position: relative;
  z-index: 5;
}
.wa-pro-strip-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  flex-wrap: nowrap;
}
.wa-pro-strip-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
}
.wa-pro-mark {
  flex: none;
  width: 22px;
  height: 22px;
  pointer-events: none;
}
.wa-pro-rail-tile .wa-pro-mark { width: 34px; height: 34px; }
html[data-wa-pro-theme="dark"] .wa-pro-mark { filter: drop-shadow(0 0 1px #E8E2FF); }
.wa-pro-chip {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--wapro-tint);
  color: var(--wapro-grape-text);
  font: 500 12px/22px var(--wapro-font);
  white-space: nowrap;
}
.wa-pro-text-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--wapro-mute);
  font: 500 12px/24px var(--wapro-font);
  white-space: nowrap;
  cursor: pointer;
}
.wa-pro-text-btn:hover { background: var(--wapro-hover); color: var(--wapro-text); }
.wa-pro-text-btn:focus-visible { outline: 2px solid var(--wapro-grape-text); outline-offset: 1px; }
.wa-pro-meta { flex: 0 0 auto; white-space: nowrap; }
.wa-pro-meta.is-urgent { color: var(--wapro-danger); font-weight: 500; }
.wa-pro-sep { flex: 0 0 auto; opacity: .5; }
.wa-pro-strip .wa-plugins-container {
  display: inline-flex !important;
  gap: 6px !important;
  align-items: center;
  flex-wrap: nowrap !important;
  margin: 0 !important;
  min-width: 0;
}
.wa-pro-strip .wa-plugins-container[hidden] { display: none !important; }
.wa-pro-strip .wa-plugin-badge {
  display: inline-flex !important;
  align-items: center;
  height: 22px;
  padding: 0 8px !important;
  border-radius: 999px !important;
  background: transparent !important;
  border: 1px solid var(--wapro-border);
  color: var(--wapro-text) !important;
  font: 500 12px/20px var(--wapro-font) !important;
  margin-left: 0 !important;
  transform: none !important;
  box-sizing: border-box;
}
.wa-pro-strip .wa-plugin-badge:hover { background: var(--wapro-hover) !important; }
.wa-pro-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  background: transparent;
  color: var(--wapro-mute);
  font: 500 12px/1 var(--wapro-font);
  cursor: pointer;
  padding: 2px 0;
}
.wa-pro-switch-track {
  position: relative;
  width: 28px;
  height: 16px;
  border-radius: 999px;
  background: var(--wapro-border);
  transition: background-color .15s ease;
}
.wa-pro-switch-track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.25);
  transition: transform .15s ease;
}
.wa-pro-switch[aria-checked="true"] { color: var(--wapro-text); }
.wa-pro-switch[aria-checked="true"] .wa-pro-switch-track { background: var(--wapro-grape); }
.wa-pro-switch[aria-checked="true"] .wa-pro-switch-track::after { transform: translateX(12px); }
.wa-pro-switch:focus-visible { outline: 2px solid var(--wapro-grape-text); outline-offset: 2px; border-radius: 4px; }
.wa-pro-switch.is-replying .wa-pro-switch-track::after { animation: wa-pro-pulse 1.2s ease-in-out infinite; }

/* ---------- Message actions: quiet until hover ---------- */
.wa-plus-message-functions {
  position: absolute;
  top: 0;
  z-index: 6;
  display: flex;
  gap: 2px;
  padding: 3px;
  margin: 0;
  border-radius: 999px;
  background: var(--wapro-surface);
  border: 1px solid var(--wapro-border);
  box-shadow: var(--wapro-shadow);
  opacity: 0;
  width: max-content;
  box-sizing: border-box;
  pointer-events: none;
  /* Allow the pointer to cross the reaction gap without covering the native button. */
  transition: opacity .08s ease .10s, pointer-events 0s .10s allow-discrete;
  flex-wrap: wrap;
}
/* The observer measures the available space on hover and focus. Park hidden
   controls at their origin so they never widen the chat's scroll area. */
.wa-plus-message-functions:not([style]) { left: 0; max-width: 100%; }
[data-id]:hover .wa-plus-message-functions,
[data-message-id]:hover .wa-plus-message-functions,
.wa-plus-message-functions:hover,
.wa-plus-message-functions:has(:focus-visible),
.wa-plus-message-functions:has(button:disabled) {
  opacity: 1;
  transition-delay: 0s;
  pointer-events: auto;
}
.wa-plus-message-functions .wa-plus-function-btn {
  width: 28px;
  height: 28px;
  min-width: 0;
  min-height: 0;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  box-shadow: none;
  filter: none;
  transform: none;
  color: var(--wapro-mute);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.wa-plus-message-functions .wa-plus-function-btn:hover {
  background: var(--wapro-tint);
  color: var(--wapro-grape-text);
}
.wa-plus-message-functions .wa-plus-function-btn:focus-visible {
  outline: 2px solid var(--wapro-grape-text);
  outline-offset: 1px;
}
.wa-plus-message-functions .wa-plus-function-btn svg { width: 16px; height: 16px; }

/* ---------- Tool row above the message box ---------- */
.wa-plus-smart-buttons.wa-toolbar {
  padding: 6px 16px 2px !important;
  gap: 6px !important;
}
.wa-plus-btn.wa-pro-tool {
  height: 28px;
  padding: 0 10px;
  gap: 6px;
  border: 1px solid var(--wapro-border);
  border-radius: 999px;
  background: var(--wapro-surface);
  color: var(--wapro-text);
  font: 500 12.5px/1 var(--wapro-font);
  box-shadow: none;
  transform: none;
  filter: none;
}
.wa-plus-btn.wa-pro-tool:hover {
  background: var(--wapro-tint);
  border-color: var(--wapro-line);
  transform: none;
  filter: none;
}
.wa-plus-btn.wa-pro-tool:focus-visible { outline: 2px solid var(--wapro-grape-text); outline-offset: 1px; }
.wa-plus-btn.wa-pro-tool .wa-plus-icon {
  width: 15px;
  height: 15px;
  margin: 0;
  background-color: var(--wapro-grape-text) !important;
}
.wa-pro-kbd {
  display: inline-block;
  min-width: 14px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--wapro-hover);
  color: var(--wapro-mute);
  font: 600 11px/14px var(--wapro-font);
  text-align: center;
}
.wa-pro-tool input[type="checkbox"] { accent-color: var(--wapro-grape); }
.wa-pro-lang-select {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  cursor: pointer;
  flex: none;
  min-width: 60px !important;
  height: 28px !important;
  border-radius: 999px !important;
  border: 1px solid var(--wapro-border) !important;
  background: var(--wapro-surface) !important;
  color: var(--wapro-text) !important;
  padding: 0 8px !important;
  font: 500 12px/1 var(--wapro-font) !important;
}

.wa-pro-lang-select:hover, .wa-pro-lang-select[aria-expanded="true"] {
  border-color: var(--wapro-grape-text) !important;
}
.wa-pro-lang-select:focus-visible { outline: 2px solid var(--wapro-grape-text); outline-offset: 1px; }

/* ---------- "/" quick reply popover ---------- */
.wa-pro-slash {
  position: fixed;
  z-index: 10001;
  width: 360px;
  max-width: calc(100vw - 24px);
  max-height: 300px;
  overflow-y: auto;
  padding: 6px;
  box-sizing: border-box;
  border-radius: 12px;
  background: var(--wapro-surface);
  border: 1px solid var(--wapro-border);
  box-shadow: var(--wapro-shadow);
  color: var(--wapro-text);
  font: 400 13px/1.35 var(--wapro-font);
}
.wa-pro-slash-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 6px;
  color: var(--wapro-mute);
  font-size: 12px;
}
.wa-pro-slash-item {
  display: block;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.wa-pro-slash-item[aria-selected="true"] { background: var(--wapro-tint); }
.wa-pro-slash-title { display: block; font-weight: 600; color: var(--wapro-text); }
.wa-pro-slash-body {
  display: block;
  margin-top: 2px;
  color: var(--wapro-mute);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.wa-pro-slash-empty { padding: 10px; color: var(--wapro-mute); font-size: 12.5px; }

@media (prefers-reduced-motion: reduce) {
  .wa-pro-rail-tile, .wa-pro-switch-track, .wa-pro-switch-track::after,
  .wa-plus-message-functions { transition: none; }
  .wa-pro-rail-tile.is-replying .wa-pro-status-dot,
  .wa-pro-switch.is-replying .wa-pro-switch-track::after { animation: none; }
}
`;
