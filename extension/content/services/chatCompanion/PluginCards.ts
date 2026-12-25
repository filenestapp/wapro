import { chatPlugins, type Plugin, type PluginContent } from '../chatPlugins';
import { t } from '../i18nService';
import { debugLogger } from '../../utils/debug';
import { toast } from '../../utils/toastUtils';
import { button, element } from './dom';

const MAX_ROWS = 60;
const SYNCED_MS = 2000;
const MAX_DEPTH = 10;
const MAX_TEXT = 2000;

const cut = (text: string): string => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);

/** Objects and lists in the answer become one row for each value, with the way to it as the label. */
export function rowsOf(value: unknown, path: string[] = []): Array<[label: string, value: string]> {
  if (typeof value !== 'object' || value === null) return [[path.join(' · '), String(value ?? '–')]];
  if (path.length >= MAX_DEPTH) return [[path.join(' · '), '…']];
  const isList = Array.isArray(value);
  return Object.entries(value).flatMap(([key, item]) => rowsOf(item, [...path, isList ? String(Number(key) + 1) : key]));
}

/** What the plugins say about the customer of one chat. Always text, never HTML. */
export class PluginCards {
  readonly element = element('div', '');
  private shown?: Plugin[];

  constructor(private chatId: string) {
    this.update();
  }

  update(): void {
    const plugins = chatPlugins.get(this.chatId) || [];
    if (plugins === this.shown) return;
    this.shown = plugins;
    this.element.replaceChildren(...plugins.map(plugin => this.buildSafely(plugin)));
  }

  /** An answer that cannot be shown must not stop the other cards or the rest of the companion. */
  private buildSafely(plugin: Plugin): HTMLElement {
    try {
      return this.buildCard(plugin);
    } catch (error) {
      debugLogger.error('[ChatCompanion] Failed to show a plugin:', error);
      const section = element('section', 'wa-pro-companion-section wa-pro-companion-plugin');
      section.append(element('p', 'wa-pro-companion-mute', t('companionPluginFailed')));
      return section;
    }
  }

  private buildCard({ id, name, content: answer }: Plugin): HTMLElement {
    const { name: title, content, link, sync }: PluginContent = answer || {};
    const section = element('section', 'wa-pro-companion-section wa-pro-companion-plugin');
    const heading = element('h3', '', name);
    heading.id = `wa-pro-companion-plugin-${id}`;
    section.setAttribute('aria-labelledby', heading.id);
    const card = element('div', 'wa-pro-companion-card');
    if (title && title !== name) card.append(element('strong', '', cut(title)));

    const hasContent = !!content || content === 0 || content === false;
    const rows = hasContent && typeof content === 'object' ? rowsOf(content) : [];
    if (rows.length > 0) {
      const list = element('dl', 'wa-pro-companion-rows');
      rows.slice(0, MAX_ROWS).forEach(([label, value]) => list.append(element('dt', '', cut(label)), this.buildValue(value)));
      card.append(list);
      if (rows.length > MAX_ROWS) card.append(element('p', 'wa-pro-companion-mute', `+${rows.length - MAX_ROWS}`));
    } else if (hasContent && typeof content !== 'object') {
      const text = element('p', 'wa-pro-companion-plugin-text', cut(String(content)));
      text.dir = 'auto';
      card.append(text);
    } else if (!title) {
      card.append(element('p', 'wa-pro-companion-mute', t('companionPluginEmpty')));
    }

    const actions = element('div', 'wa-pro-companion-actions');
    if (typeof link === 'string' && /^https?:\/\//i.test(link)) {
      const open = element('a', 'wa-pro-companion-link', t('companionPluginOpen'));
      open.href = link;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      actions.append(open);
    }
    if (hasContent && typeof content !== 'object') {
      actions.append(button('wa-pro-companion-link', t('msgActionCopy'), () => void this.copy(String(content))));
    }
    const error = sync ? [this.addSync(id, actions)] : [];
    if (actions.childElementCount > 0) card.append(actions, ...error);
    section.append(heading, card);
    return section;
  }

  /** A click copies it. */
  private buildValue(value: string): HTMLElement {
    const node = element('dd', '');
    const copy = button('', cut(value), () => void this.copy(value));
    copy.dir = 'auto';
    copy.title = t('msgActionCopy');
    node.append(copy);
    return node;
  }

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  private addSync(pluginId: string, actions: HTMLElement): HTMLElement {
    const error = element('p', 'wa-pro-companion-error');
    error.setAttribute('role', 'alert');
    let isBusy = false;
    // Not `disabled`: the button keeps the focus.
    const setBusy = (busy: boolean) => {
      isBusy = busy;
      node.setAttribute('aria-disabled', String(busy));
    };
    const sync = async () => {
      if (isBusy) return;
      setBusy(true);
      error.textContent = '';
      node.textContent = t('companionSyncing');
      try {
        await chatPlugins.sync(pluginId, this.chatId);
        node.textContent = t('companionSynced');
        // A second click right after it does not send it again.
        setTimeout(() => {
          node.textContent = t('companionSync');
          setBusy(false);
        }, SYNCED_MS);
      } catch (reason) {
        node.textContent = t('companionSync');
        // The reason can also be that nobody knows whether it was synced.
        error.textContent = (reason instanceof Error && reason.message) || t('companionSyncFailed');
        setBusy(false);
      }
    };
    const node = button('wa-pro-companion-link', t('companionSync'), () => void sync());
    // Enter that is held down syncs once.
    node.addEventListener('keydown', event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); });
    actions.append(node);
    // Built again during a sync: wait for the same answer.
    if (chatPlugins.isSyncing(pluginId, this.chatId)) void sync();
    return error;
  }
}
