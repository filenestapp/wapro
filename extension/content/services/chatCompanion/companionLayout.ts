/** Width over the chat, and the least it gets as a column. */
export const COMPANION_WIDTH = 320;
/** From here on the companion has its own column. Below it lies over the chat. */
export const WIDE_WINDOW = 1280;
/** WhatsApp's contact info can be open too. The chat keeps at least this width. */
export const MIN_CHAT_WIDTH = 420;
// Beside each other the chat list, the chat and the companion have 2 : 5 : 3 of the width next to WhatsApp's left bar.
const LIST_SHARE = 0.2;
const COMPANION_SHARE = 0.3;
const MIN_LIST_WIDTH = 240;
const MAX_COMPANION_WIDTH = 560;

const MODE_ATTR = 'data-wa-pro-companion';
const COLUMN_ATTR = 'data-wa-pro-column';
const PREFERENCE_KEY = 'wa-pro-companion';

/** beside: WhatsApp gets narrower. over: it lies on the chat until the person clicks elsewhere. */
export type CompanionMode = 'hidden' | 'collapsed' | 'beside' | 'over';

/** Remembered on this device. Only a choice made while there was room for a column counts. */
export function prefersOpen(): boolean {
  try {
    return localStorage.getItem(PREFERENCE_KEY) !== 'collapsed';
  } catch {
    return true;
  }
}

export function savePreference(open: boolean): void {
  try {
    localStorage.setItem(PREFERENCE_KEY, open ? 'open' : 'collapsed');
  } catch {
    // Without storage it starts open again next time.
  }
}

export function currentMode(): CompanionMode {
  return (document.documentElement.getAttribute(MODE_ATTR) as CompanionMode | null) || 'hidden';
}

interface Columns {
  list: HTMLElement;
  chat: HTMLElement;
}

/** The two columns of WhatsApp, found by what is in them. Its class names change with every version. */
function findColumns(): Columns | null {
  const side = document.querySelector<HTMLElement>('#side');
  let chat = document.querySelector<HTMLElement>('#main');
  if (!side || !chat) return null;
  while (chat.parentElement && !chat.parentElement.contains(side)) chat = chat.parentElement;
  const list = [...(chat.parentElement?.children || [])].find(child => child.contains(side));
  return list ? { list: list as HTMLElement, chat } : null;
}

const chatRect = (): DOMRect | undefined => document.querySelector('#main')?.getBoundingClientRect();

export class CompanionLayout {
  /** The chat list of this WhatsApp version did not follow, so it keeps its own width. */
  private listKeepsWidth = false;

  private widths(columns: Columns | null): { list: number; companion: number } {
    let bar = 0;
    const app = document.querySelector('#app')?.getBoundingClientRect();
    if (columns && app) {
      const list = columns.list.getBoundingClientRect();
      // At the left, or at the right in Arabic and Hebrew.
      bar = Math.max(0, Math.min(list.left - app.left, app.right - list.right));
    }
    const width = window.innerWidth - bar;
    return {
      list: Math.max(MIN_LIST_WIDTH, Math.round(width * LIST_SHARE)),
      companion: Math.min(MAX_COMPANION_WIDTH, Math.max(COMPANION_WIDTH, Math.round(width * COMPANION_SHARE))),
    };
  }

  /** Whether the companion can have its own column now. */
  hasRoom(): boolean {
    if (window.innerWidth < WIDE_WINDOW) return false;
    const chat = chatRect();
    if (!chat?.width) return true;
    if (currentMode() === 'beside') return chat.width >= MIN_CHAT_WIDTH;
    const columns = findColumns();
    const { list, companion } = this.widths(columns);
    const gained = columns && !this.listKeepsWidth ? columns.list.getBoundingClientRect().width - list : 0;
    return chat.width + gained - companion >= MIN_CHAT_WIDTH;
  }

  /** Returns false if WhatsApp did not get narrower: the chat would lie under the companion. */
  apply(mode: CompanionMode): boolean {
    const html = document.documentElement;
    if (mode !== 'beside') {
      document.querySelectorAll(`[${COLUMN_ATTR}]`).forEach(column => column.removeAttribute(COLUMN_ATTR));
      html.style.removeProperty('--wapro-companion-width');
      html.style.removeProperty('--wapro-list-width');
      if (mode === 'hidden') html.removeAttribute(MODE_ATTR);
      else html.setAttribute(MODE_ATTR, mode);
      return true;
    }
    const columns = findColumns();
    const widths = this.widths(columns);
    html.style.setProperty('--wapro-companion-width', `${widths.companion}px`);
    html.style.setProperty('--wapro-list-width', `${widths.list}px`);
    if (columns && !this.listKeepsWidth) this.markColumns(columns);
    html.setAttribute(MODE_ATTR, mode);
    if (columns && !this.listKeepsWidth && !this.listFollowed(columns, widths.list)) {
      this.listKeepsWidth = true;
      document.querySelectorAll(`[${COLUMN_ATTR}]`).forEach(column => column.removeAttribute(COLUMN_ATTR));
    }
    const chat = chatRect();
    return !chat?.width || chat.right <= window.innerWidth - widths.companion + 1;
  }

  private markColumns({ list, chat }: Columns): void {
    const row = chat.parentElement!;
    const [place, whole] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
    const rtl = getComputedStyle(row).direction === 'rtl';
    // New chat, settings and others open in a layer above, which has a list column and a chat column of its own.
    const isList = (column: Element) => {
      const own = column.getBoundingClientRect();
      const sameStart = Math.abs(rtl ? own.right - place.right : own.left - place.left) < 2;
      return sameStart && own.width > 0 && own.width < whole.width / 2;
    };
    for (const layer of row.children) {
      if (layer === chat) layer.setAttribute(COLUMN_ATTR, 'chat');
      else if (layer === list || isList(layer)) layer.setAttribute(COLUMN_ATTR, 'list');
      else {
        const columns = [...layer.children];
        const own = columns.find(isList);
        if (!own) continue;
        own.setAttribute(COLUMN_ATTR, 'list');
        columns.filter(column => column !== own && Number(getComputedStyle(column).flexGrow) > 0)
          .forEach(column => column.setAttribute(COLUMN_ATTR, 'chat'));
      }
    }
  }

  private listFollowed({ list, chat }: Columns, width: number): boolean {
    const [a, b] = [list.getBoundingClientRect(), chat.getBoundingClientRect()];
    // Not on the screen, for example while another part of WhatsApp is open.
    if (!a.width || !b.width) return true;
    const gap = Math.min(Math.abs(b.left - a.right), Math.abs(a.left - b.right));
    return Math.abs(a.width - width) < 2 && gap < 2;
  }
}
