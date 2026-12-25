import { fullLanguage, languageFlag, LANGUAGES, localLanguageName } from '../../config/languageConfig';

type Language = typeof LANGUAGES[number];
interface PickerOptions {
  value: string;
  languages: Language[];
  /** The language on the screen. */
  locale: string;
  searchLanguages: string;
  noLanguagesFound: string;
  onChange: (code: string) => void;
}

// The panel and the isolated content script have separate documents and bundles.
// Mount in the current document so scrolling cards and transformed dialogs cannot clip the list.
let active: { trigger: HTMLButtonElement; close: (restoreFocus?: boolean) => void } | undefined;

export function closeLanguagePicker(trigger: HTMLButtonElement) {
  if (active?.trigger === trigger) active.close();
}

export function toggleLanguagePicker(trigger: HTMLButtonElement, options: PickerOptions) {
  if (trigger.disabled || !trigger.isConnected) return;
  if (active?.trigger === trigger) return active.close(true);
  active?.close();

  const popup = document.createElement('div');
  popup.className = 'wa-pro-language-popup';
  const style = document.createElement('style');
  style.textContent = pickerStyles;
  const input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = options.searchLanguages;
  input.setAttribute('aria-label', options.searchLanguages);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'true');

  const list = document.createElement('div');
  list.id = 'wa-pro-language-options';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', options.searchLanguages);
  input.setAttribute('aria-controls', list.id);
  trigger.setAttribute('aria-controls', list.id);
  trigger.setAttribute('aria-expanded', 'true');
  popup.append(style, input, list);
  document.body.append(popup);

  const events = new AbortController();
  const { signal } = events;
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
  const visibility = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) close();
  });
  function close(restoreFocus = false) {
    if (signal.aborted) return;
    events.abort();
    resize?.disconnect();
    visibility?.disconnect();
    active = undefined;
    popup.remove();
    trigger.removeAttribute('aria-controls');
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }
  active = { trigger, close };

  function position() {
    if (!trigger.isConnected || trigger.disabled) return close();
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft ?? 0;
    const y = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const margin = 8;
    const gap = 5;
    const available = height - 2 * margin;
    const maxHeight = Math.min(300, available);
    const above = rect.top - y - margin - gap;
    const below = y + height - margin - rect.bottom - gap;
    const flip = below < maxHeight && above > below;
    const popupWidth = Math.min(296, width - 2 * margin);
    const left = Math.max(x + margin, Math.min(rect.left, x + width - margin - popupWidth));
    // On very short screens allow overlap so search and at least one option stay usable.
    const room = Math.min(maxHeight, Math.max(108, flip ? above : below));
    popup.style.width = popupWidth + 'px';
    popup.style.maxHeight = room + 'px';
    popup.style.left = left + 'px';
    const top = flip ? rect.top - gap - popup.offsetHeight : rect.bottom + gap;
    popup.style.top = Math.max(y + margin, Math.min(top, y + height - margin - popup.offsetHeight)) + 'px';
  }

  let matches = options.languages;
  let index = -1;
  function highlight(next: number) {
    list.children[index]?.removeAttribute('data-active');
    index = next;
    const row = list.children[index] as HTMLElement | undefined;
    if (!row) return input.removeAttribute('aria-activedescendant');
    row.dataset.active = 'true';
    input.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView?.({ block: 'nearest' });
  }
  function select(language: Language) {
    if (signal.aborted || !trigger.isConnected || trigger.disabled) return close();
    close(true);
    options.onChange(language.code);
  }
  function render() {
    const query = input.value.trim().toLowerCase();
    matches = options.languages.filter(language =>
      [language.code, language.nativeName, language.name, localLanguageName(language, options.locale)].some(text => text.toLowerCase().includes(query)));
    list.replaceChildren();
    for (const language of matches) {
      const row = document.createElement('div');
      row.id = list.id + '-' + language.code;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(language.code === options.value));
      const flag = document.createElement('span');
      flag.setAttribute('aria-hidden', 'true');
      flag.textContent = languageFlag(language.code);
      const name = document.createElement('span');
      name.textContent = fullLanguage(language, options.locale);
      const code = document.createElement('span');
      code.textContent = language.code.toUpperCase();
      row.append(flag, name, code);
      row.onmousedown = event => event.preventDefault();
      row.onclick = () => select(language);
      list.append(row);
    }
    if (!matches.length) {
      const empty = document.createElement('div');
      empty.setAttribute('role', 'status');
      empty.textContent = options.noLanguagesFound;
      list.append(empty);
    }
    position();
    const preferred = matches.findIndex(lang => lang.code === (query || options.value));
    highlight(matches.length ? Math.max(0, preferred) : -1);
  }

  input.oninput = render;
  input.onkeydown = event => {
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    const { key } = event;
    if (key === 'Tab') return close(true);
    if (!['Escape', 'Enter', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    if (key === 'Escape') return close(true);
    if (!matches.length) return;
    if (key === 'Enter') return select(matches[index]);
    if (key === 'Home' || key === 'End') return highlight(key === 'Home' ? 0 : matches.length - 1);
    highlight((index + (key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
  };
  input.onkeyup = input.onkeypress = event => event.stopPropagation();
  const outside = (event: Event) => {
    const target = event.target as Node;
    if (!popup.contains(target) && !trigger.contains(target)) close();
  };
  document.addEventListener('pointerdown', outside, { capture: true, signal });
  document.addEventListener('focusin', outside, { capture: true, signal });
  window.addEventListener('scroll', event => {
    if (event.target !== list) position();
  }, { capture: true, signal });
  window.addEventListener('resize', position, { signal });
  window.visualViewport?.addEventListener('resize', position, { signal });
  window.visualViewport?.addEventListener('scroll', position, { signal });
  resize?.observe(trigger);
  visibility?.observe(trigger);
  render();
  input.focus({ preventScroll: true });
}

// Both bundles inject the same scoped styles without a separate content CSS build.
const pickerStyles = `
.wa-pro-language-popup {
  --picker-bg: #fff; --picker-text: #16132B; --picker-muted: #625D76;
  --picker-line: #E0DDEB; --picker-accent: #5B3BEA; --picker-tint: #F3F0FF;
  position: fixed; z-index: 2147483647; display: flex; flex-direction: column;
  padding: 8px; gap: 6px; border: 1px solid var(--picker-line); border-radius: 12px;
  box-shadow: 0 8px 28px rgba(22,19,43,.2); background: var(--picker-bg); color: var(--picker-text);
  font: 400 14px/20px var(--wapro-font, system-ui, sans-serif); text-align: left; direction: ltr;
}
html.dark .wa-pro-language-popup, html[data-wa-pro-theme="dark"] .wa-pro-language-popup {
  --picker-bg: #1F2937; --picker-text: #F9FAFB; --picker-muted: #D1D5DB;
  --picker-line: #4B5563; --picker-accent: #B9A8FF; --picker-tint: #383459;
}
.wa-pro-language-popup, .wa-pro-language-popup * { box-sizing: border-box; }
.wa-pro-language-popup input {
  width: 100%; flex: none; padding: 6px 10px; color: inherit; font: inherit;
  background: var(--picker-bg); border: 1px solid var(--picker-accent); border-radius: 7px;
  outline: 1px solid var(--picker-accent);
}
.wa-pro-language-popup input::placeholder { color: var(--picker-muted); }
.wa-pro-language-popup [role=listbox] { overflow-y: auto; overscroll-behavior: contain; }
.wa-pro-language-popup [role=option], .wa-pro-language-popup [role=status] {
  display: flex; align-items: center; gap: 8px; padding: 8px; border-radius: 7px; overflow-wrap: anywhere;
}
.wa-pro-language-popup [role=option] { cursor: pointer; }
.wa-pro-language-popup [role=option] span:last-child { margin-left: auto; font-size: 12px; color: var(--picker-muted); }
.wa-pro-language-popup [role=option][aria-selected=true] { font-weight: 600; color: var(--picker-accent); }
.wa-pro-language-popup [role=option]:hover, .wa-pro-language-popup [data-active] { background: var(--picker-tint); }
`;
