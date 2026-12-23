export const HOVER_TIP_ATTR = 'data-wa-pro-tip';
export const HOVER_TIP_SIDE_ATTR = 'data-wa-pro-tip-side';

const SHOW_DELAY_MS = 120;
const GAP = 8;

/**
 * Shows the text of `data-wa-pro-tip` next to an element inside `root` while it is
 * hovered or has keyboard focus. `data-wa-pro-tip-side="bottom"` puts it below,
 * otherwise it goes to the right. Returns a cleanup function.
 *
 * The panel and the content script have separate documents and bundles, so the tip
 * carries its own styles. It mounts on body, where scrolling menus cannot clip it.
 */
export function attachHoverTips(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  const events = new AbortController();
  const { signal } = events;
  let anchor: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tip: HTMLElement | null = null;

  const hide = () => {
    clearTimeout(timer);
    tip?.remove();
    tip = null;
    anchor = null;
  };

  const show = () => {
    const text = anchor?.getAttribute(HOVER_TIP_ATTR);
    if (!anchor?.isConnected || !text) return hide();
    tip = doc.createElement('div');
    tip.className = 'wa-pro-hover-tip';
    tip.setAttribute('role', 'tooltip');
    const style = doc.createElement('style');
    style.textContent = tipStyles;
    tip.append(style, text);
    doc.body.append(tip);

    const rect = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = tip;
    const { innerWidth, innerHeight } = window;
    const below = anchor.getAttribute(HOVER_TIP_SIDE_ATTR) === 'bottom';
    const left = below ? rect.left + (rect.width - width) / 2 : rect.right + GAP;
    const top = below ? rect.bottom + GAP : rect.top + (rect.height - height) / 2;
    tip.style.left = `${Math.max(GAP, Math.min(left, innerWidth - width - GAP))}px`;
    tip.style.top = `${Math.max(GAP, Math.min(top, innerHeight - height - GAP))}px`;
  };

  const target = (event: Event) => {
    const found = (event.target as Element | null)?.closest?.<HTMLElement>(`[${HOVER_TIP_ATTR}]`);
    return found && root.contains(found) ? found : null;
  };
  const start = (next: HTMLElement | null) => {
    if (next === anchor) return;
    hide();
    // An open language list sits where the tip would go.
    if (!next || next.querySelector('[aria-haspopup="listbox"][aria-expanded="true"]')) return;
    anchor = next;
    timer = setTimeout(show, SHOW_DELAY_MS);
  };

  root.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'touch') start(target(event));
  }, { signal });
  root.addEventListener('pointerleave', hide, { signal });
  root.addEventListener('focusin', (event) => {
    if ((event.target as Element).matches(':focus-visible')) start(target(event));
  }, { signal });
  root.addEventListener('focusout', hide, { signal });
  root.addEventListener('pointerdown', hide, { signal });
  root.addEventListener('click', hide, { signal });
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  }, { capture: true, signal });
  window.addEventListener('scroll', hide, { capture: true, signal });
  window.addEventListener('resize', hide, { signal });
  window.addEventListener('blur', hide, { signal });

  return () => {
    events.abort();
    hide();
  };
}

const tipStyles = `
.wa-pro-hover-tip {
  position: fixed; z-index: 2147483647; box-sizing: border-box; width: max-content;
  max-width: min(260px, calc(100vw - 16px)); padding: 6px 10px; border-radius: 8px;
  background: #16132B; color: #fff; box-shadow: 0 4px 14px rgba(22,19,43,.25);
  font: 500 12px/18px var(--wapro-font, system-ui, sans-serif); text-align: left;
  overflow-wrap: anywhere; pointer-events: none;
}
html.dark .wa-pro-hover-tip, html[data-wa-pro-theme="dark"] .wa-pro-hover-tip {
  background: #F3F0FF; color: #16132B;
}
`;
