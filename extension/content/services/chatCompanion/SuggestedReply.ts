import { t } from '../i18nService';
import { button, element } from './dom';
import type { ReplyDesk, ReplyState, ReplyStep } from './replyDesk';

// "Send" or "write" (which uses credits) can appear under the pointer of somebody who clicks twice.
const CALM_MS = 600;

/** The card with the suggested reply for one chat. */
export class SuggestedReply {
  readonly element = element('section', 'wa-pro-companion-reply');
  private box: HTMLTextAreaElement | null = null;
  private notice = element('p', 'wa-pro-companion-reply-notice');
  private actions = element('div', 'wa-pro-companion-actions');
  private body = element('div', '');
  private step?: ReplyStep;
  private shown = '';
  private since = 0;
  /** Asks before a changed text is replaced. */
  private asking = false;

  constructor(private chatId: string, private desk: ReplyDesk, private openSettings: () => void) {
    const title = element('h3', '', t('companionReply'));
    title.id = 'wa-pro-companion-reply';
    this.element.setAttribute('aria-labelledby', title.id);
    this.element.tabIndex = -1;
    this.notice.setAttribute('role', 'status');
    this.element.append(title, this.body, this.notice, this.actions);
    this.update();
  }

  update(): void {
    const state = this.desk.get(this.chatId);
    const { step, text, newer, notice } = state;
    const shown = [step, state.basis, state.filled || state.maybeFilled].join(' ');
    // Nothing was there before the first card, so its "write" works at once.
    if (shown !== this.shown) this.since = !this.shown && step === 'idle' ? 0 : Date.now();
    if (shown !== this.shown) this.asking = false;
    this.shown = shown;
    const hadFocus = this.element.contains(document.activeElement);
    const before = this.step;
    this.step = step;
    const editable = step === 'ready' || step === 'sending';
    if (editable && this.box) {
      if (this.box.value !== text) this.box.value = text;
    } else if (editable) {
      this.body.replaceChildren(this.buildBox(text));
    } else {
      this.box = null;
      const lines: Record<string, string> = {
        idle: t('companionReplyHint'), setup: t('companionReplySetup'), writing: t('companionReplyWriting'),
      };
      const line = element('p', lines[step] ? 'wa-pro-companion-mute' : 'wa-pro-companion-reply-text', lines[step] || text);
      line.dir = 'auto';
      this.body.replaceChildren(line);
    }
    if (this.box) this.box.readOnly = step === 'sending';
    this.element.setAttribute('aria-busy', String(step === 'writing' || step === 'sending'));
    const about = step === 'failed' ? 'quickReplySendFailed' : step === 'sent' ? 'companionReplySent' : step === 'unsure' ? 'companionReplyUnsure'
      : step === 'ready' && newer ? 'companionReplyNewer' : '';
    this.notice.textContent = [about, notice, this.asking && 'companionReplyReplace'].filter(Boolean).map(key => t(key as string)).join('\n');
    this.notice.classList.toggle('is-warning', this.asking || !!notice || step === 'unsure' || step === 'failed' || (step === 'ready' && newer));

    const focused = this.actions.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.act : undefined;
    this.actions.replaceChildren(...this.buttons(state));
    this.fitBox();
    const now = document.activeElement;
    if (!hadFocus || (now !== this.element && this.element.contains(now))) return;
    // Never to "send" by itself: a key that is still held down would send it.
    const same = before === step ? this.actions.querySelector<HTMLElement>(`[data-act="${focused}"]:not([data-act="send"]):not(:disabled)`) : null;
    (same || (step === 'ready' ? this.box : null) || this.element).focus();
  }

  fitBox(): void {
    if (!this.box) return;
    this.box.style.height = 'auto';
    if (this.box.scrollHeight) this.box.style.height = `${this.box.scrollHeight + 2}px`;
  }

  private ask(asking: boolean): void {
    this.asking = asking;
    this.since = Date.now();
    this.update();
    // A key that is still held down must not replace the text.
    if (asking && this.actions.contains(document.activeElement)) this.actions.querySelector<HTMLElement>('[data-act="keep"]')!.focus();
  }

  private buildBox(text: string): HTMLTextAreaElement {
    const box = element('textarea', '');
    box.value = text;
    box.dir = 'auto';
    box.setAttribute('aria-label', t('companionReply'));
    box.addEventListener('input', () => {
      const wasEmpty = this.actions.querySelector<HTMLButtonElement>('[data-act="fill"]')?.disabled;
      this.desk.edit(this.chatId, box.value);
      this.fitBox();
      if (wasEmpty !== !box.value.trim()) this.actions.replaceChildren(...this.buttons(this.desk.get(this.chatId)));
    });
    this.box = box;
    return box;
  }

  private buttons({ step, text, newer, filled, maybeFilled, filling, notice }: ReplyState): HTMLElement[] {
    const calm = () => Date.now() - this.since >= CALM_MS;
    const act = (name: string, kind: 'primary' | 'secondary' | 'link', label: string, onClick: () => void) => {
      const node = button(`wa-pro-companion-${kind}`, t(label), onClick);
      node.dataset.act = name;
      node.disabled = !!filling;
      return node;
    };
    const write = (kind: 'primary' | 'link', label: string) => {
      // In one line: the price is for this button only.
      const group = element('span', 'wa-pro-companion-reply-write');
      group.append(act('write', kind, label, () => {
        if (!calm()) return;
        const now = this.desk.get(this.chatId);
        const changed = (step === 'ready' || step === 'unsure' || step === 'failed') && !!now.text.trim() && now.text.trim() !== now.written.trim();
        if (changed && !this.asking) this.ask(true);
        else {
          this.asking = false;
          void this.desk.write(this.chatId);
        }
      }), element('span', 'wa-pro-companion-mute', t('companionReplyCost')));
      return group;
    };
    const setup = () => act('setup', 'primary', 'companionReplySetupAction', this.openSettings);
    // The text from before is still there.
    const missing = () => (notice === 'companionReplySetup' ? [setup()] : []);
    const fill = () => act('fill', 'secondary', 'companionFill', () => {
      if (calm()) void this.desk.fill(this.chatId);
    });

    if (this.asking) return [write('primary', 'companionReplyAgain'), act('keep', 'link', 'cancel', () => this.ask(false))];
    switch (step) {
      case 'writing': return [];
      case 'setup': return [setup(), write('link', 'companionRetry')];
      case 'sending': {
        const node = act('send', 'primary', 'companionSending', () => undefined);
        node.disabled = true;
        return [node];
      }
      case 'sent': return [...missing(), write('link', 'companionReplyAnother')];
      case 'failed':
      case 'unsure': return [...missing(), fill(), write('link', 'companionReplyAgain')];
      case 'ready': {
        const send = act('send', 'primary', newer ? 'companionSendAnyway' : 'companionSend', () => {
          if (calm()) void this.desk.send(this.chatId);
        });
        const empty = !text.trim();
        const fillIn = fill();
        send.disabled = empty || !!filling;
        fillIn.disabled = empty || !!filling;
        return [...missing(), ...(filled || maybeFilled ? [] : [send]), fillIn, write('link', 'companionReplyAgain')];
      }
      default: return [write('primary', 'companionReplyWrite')];
    }
  }
}
