import { ActiveChatService } from '../ActiveChatService';
import { Singleton } from '../../utils/Singleton';
import { debugLogger } from '../../utils/debug';
import { toast } from '../../utils/toastUtils';
import { ensureWAProUI } from '../../utils/waProUI';
import { t } from '../i18nService';
import { PermissionService } from '../PermissionService';
import { KnowledgeEntry, QuickReplyManager } from '../smartReply/managers/QuickReplyManager';

const COMPOSE_SELECTOR = 'footer [contenteditable="true"]';
const CACHE_MS = 30_000;
const MAX_ITEMS = 8;

/** The text after a leading "/", when the whole message box is a slash command. */
export function parseSlashQuery(text: string): string | null {
  const match = text.replace(/ /g, ' ').replace(/\n+$/, '').match(/^\/([^\s/]{0,40})$/);
  return match ? match[1] : null;
}

/** Quick replies whose title starts with the query come first, then other matches. */
export function rankQuickReplies(entries: KnowledgeEntry[], query: string, limit = MAX_ITEMS): KnowledgeEntry[] {
  const q = query.toLowerCase();
  // Workflow replies store a workflow id in `answer`, which must never be pasted into a chat.
  const isText = (entry: KnowledgeEntry) => (entry.answerType || entry.type || 'text') === 'text';
  const textEntries = entries.filter((entry) => isText(entry) && entry.title);
  if (!q) return textEntries.slice(0, limit);
  const starts: KnowledgeEntry[] = [];
  const contains: KnowledgeEntry[] = [];
  for (const entry of textEntries) {
    const title = String(entry.title).toLowerCase();
    if (title.startsWith(q)) starts.push(entry);
    else if (title.includes(q) || String(entry.answer || '').toLowerCase().includes(q)) contains.push(entry);
  }
  return [...starts, ...contains].slice(0, limit);
}

/**
 * Typing "/" at the start of an empty message box lists quick replies above
 * it. Arrow keys pick, Enter or Tab fills the reply in, Esc closes.
 */
export class SlashReplyUI extends Singleton<SlashReplyUI> {
  private started = false;
  private popover: HTMLDivElement | null = null;
  private items: KnowledgeEntry[] = [];
  private activeIndex = 0;
  private query: string | null = null;
  private cache: { at: number; entries: KnowledgeEntry[] } | null = null;
  private loading: Promise<KnowledgeEntry[]> | null = null;
  private dismissedFor: string | null = null;

  constructor() {
    super();
  }

  public start(): void {
    if (this.started) return;
    this.started = true;
    ensureWAProUI();
    // WhatsApp's editor handles typing in beforeinput and cancels the native
    // input event, so check the text one frame after beforeinput or keyup.
    const schedule = (e: Event) => {
      const input = this.composeInput(e.target);
      if (input) requestAnimationFrame(() => this.onInput(input));
    };
    document.addEventListener('beforeinput', schedule, true);
    document.addEventListener('input', schedule, true);
    document.addEventListener('keyup', (e) => {
      if (['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
      schedule(e);
    }, true);
    window.addEventListener('keydown', (e) => this.onKeyDown(e), true);
    document.addEventListener('mousedown', (e) => {
      if (this.popover && !this.popover.contains(e.target as Node)) this.close();
    }, true);
    window.addEventListener('resize', () => this.position());
  }

  private composeInput(target: EventTarget | null): HTMLElement | null {
    const el = target instanceof Element ? target : null;
    return (el?.closest(COMPOSE_SELECTOR) as HTMLElement | null) || null;
  }

  private onInput(input: HTMLElement): void {
    if (!input.isConnected) return;
    const query = parseSlashQuery(input.innerText || '');
    if (query === null) {
      this.dismissedFor = null;
      this.close();
      return;
    }
    if (this.dismissedFor === query) return;
    this.dismissedFor = null;
    if (this.popover && this.query === query) return;
    if (!PermissionService.getInstance().has('quickReply')) return;
    this.query = query;
    this.load().then((entries) => {
      if (this.query !== query) return;
      this.items = rankQuickReplies(entries, query);
      this.activeIndex = 0;
      this.render(entries.length === 0);
    }).catch((error) => {
      debugLogger.warn('[SlashReply] Failed to load quick replies', error);
    });
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (!this.popover || !this.composeInput(event.target)) return;
    const hasItems = this.items.length > 0;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (!hasItems) return;
        this.activeIndex = (this.activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + this.items.length) % this.items.length;
        this.highlight();
        break;
      case 'Enter':
      case 'Tab':
        // With nothing to pick, Enter keeps its normal meaning (send).
        if (!hasItems || event.shiftKey) return;
        this.choose(this.activeIndex);
        break;
      case 'Escape':
        this.dismissedFor = this.query;
        this.close();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  private load(): Promise<KnowledgeEntry[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) {
      return Promise.resolve(this.cache.entries);
    }
    if (!this.loading) {
      this.loading = QuickReplyManager.getInstance().getKnowledgeEntriesFromIframe()
        .then((res) => {
          const entries = res?.knowledgeEntries || [];
          this.cache = { at: Date.now(), entries };
          return entries;
        })
        .finally(() => { this.loading = null; });
    }
    return this.loading;
  }

  private render(libraryEmpty: boolean): void {
    if (!this.popover) {
      this.popover = document.createElement('div');
      this.popover.className = 'wa-pro-slash';
      this.popover.id = 'wa-pro-slash';
      this.popover.setAttribute('role', 'listbox');
      this.popover.setAttribute('aria-label', t('toolQuickReply'));
      document.body.appendChild(this.popover);
    }
    const pop = this.popover;
    pop.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'wa-pro-slash-head';
    head.textContent = t('slashHint');
    pop.appendChild(head);

    if (this.items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'wa-pro-slash-empty';
      empty.textContent = libraryEmpty ? t('slashNone') : t('slashEmpty').replace('{0}', this.query || '');
      pop.appendChild(empty);
    }

    this.items.forEach((entry, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'wa-pro-slash-item';
      item.id = `wa-pro-slash-item-${index}`;
      item.setAttribute('role', 'option');
      const title = document.createElement('span');
      title.className = 'wa-pro-slash-title';
      title.textContent = String(entry.title);
      const body = document.createElement('span');
      body.className = 'wa-pro-slash-body';
      body.textContent = String(entry.answer || '').replace(/\s+/g, ' ');
      item.appendChild(title);
      item.appendChild(body);
      item.addEventListener('mousedown', (e) => e.preventDefault());
      item.addEventListener('click', () => this.choose(index));
      item.addEventListener('mouseenter', () => {
        this.activeIndex = index;
        this.highlight();
      });
      pop.appendChild(item);
    });

    this.highlight();
    this.position();
  }

  private highlight(): void {
    if (!this.popover) return;
    this.popover.querySelectorAll('.wa-pro-slash-item').forEach((el, index) => {
      el.setAttribute('aria-selected', String(index === this.activeIndex));
      if (index === this.activeIndex) (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    });
    const input = document.querySelector(COMPOSE_SELECTOR);
    if (input && this.items.length) {
      input.setAttribute('aria-activedescendant', `wa-pro-slash-item-${this.activeIndex}`);
    }
  }

  private position(): void {
    const pop = this.popover;
    const footer = document.querySelector('footer');
    if (!pop || !footer) return;
    const footerRect = footer.getBoundingClientRect();
    const input = footer.querySelector(COMPOSE_SELECTOR) as HTMLElement | null;
    const left = Math.max(12, (input?.getBoundingClientRect().left ?? footerRect.left + 16) - 8);
    pop.style.left = `${Math.min(left, window.innerWidth - pop.offsetWidth - 12)}px`;
    pop.style.bottom = `${Math.max(12, window.innerHeight - footerRect.top + 8)}px`;
  }

  private async choose(index: number): Promise<void> {
    const entry = this.items[index];
    if (!entry) return;
    const chatId = ActiveChatService.getInstance().getCurrentActiveChatId() || undefined;
    this.close();
    try {
      await QuickReplyManager.getInstance().applyQuickReply(String(entry.answer || ''), false, chatId);
    } catch (error) {
      debugLogger.error('[SlashReply] Failed to insert quick reply', error);
      toast.error(t('slashInsertFailed'));
    }
  }

  public close(): void {
    this.query = null;
    this.items = [];
    document.querySelector(COMPOSE_SELECTOR)?.removeAttribute('aria-activedescendant');
    this.popover?.remove();
    this.popover = null;
  }
}
